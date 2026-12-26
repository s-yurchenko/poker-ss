import { DatabaseSync } from 'node:sqlite'
import type { Applied, Command, Game, Rules, Settings, Template } from '../../shared/types.ts'
import { initialSchema } from './schema.ts'
import { readBackup, readTemplate } from './validation.ts'

function decode<T>(value: unknown): T {
  if (typeof value !== 'string') throw new Error('В базе данных ожидался документ JSON')
  return JSON.parse(value) as T
}

function json(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
    const keys = Object.keys(item).sort()
    return Object.fromEntries(keys.map((key) => [key, Reflect.get(item, key)]))
  })
}

export class Store {
  private db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;')
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version
      if (version === 0) {
        this.transaction('BEGIN IMMEDIATE', () => {
          this.db.exec(initialSchema)
          if (this.db.prepare('PRAGMA foreign_key_check').get()) {
            throw new Error('Не удалось проверить связи при обновлении базы данных')
          }
        })
      } else if (version !== 1) {
        throw new Error('Эта версия Poker SS не поддерживает схему базы данных')
      }
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close(): void {
    this.db.close()
  }

  private transaction<T>(begin: 'BEGIN' | 'BEGIN IMMEDIATE', run: () => T): T {
    this.db.exec(begin)
    try {
      const result = run()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  active(): Game | null {
    const row = this.db.prepare("SELECT state_json FROM games WHERE phase <> 'completed'").get()
    return row ? decode<Game>(row.state_json) : null
  }

  history(): Game[] {
    return this.completedRows().map((row) => decode<Game>(row.state_json))
  }

  private completedRows() {
    return this.db
      .prepare(
        `
      SELECT state_json, initial_rules_json
      FROM games
      WHERE phase = 'completed'
      ORDER BY started_at_ms DESC, id
    `,
      )
      .all()
  }

  templates(): Template[] {
    return this.db
      .prepare('SELECT id, rules_json FROM templates ORDER BY name, id')
      .all()
      .map((row) => ({ id: String(row.id), rules: decode<Rules>(row.rules_json) }))
  }

  settings(): Settings {
    const row = this.db.prepare('SELECT sound_enabled, volume_percent FROM app_settings WHERE id = 1').get()
    if (!row) throw new Error('Настройки приложения отсутствуют')
    return { sound: row.sound_enabled === 1, volume: Number(row.volume_percent) }
  }

  setSettings(settings: Settings): void {
    if (
      typeof settings.sound !== 'boolean' ||
      !Number.isInteger(settings.volume) ||
      settings.volume < 0 ||
      settings.volume > 100
    ) {
      throw new Error('Громкость должна быть целым числом от 0 до 100')
    }
    this.db
      .prepare('UPDATE app_settings SET sound_enabled = ?, volume_percent = ? WHERE id = 1')
      .run(Number(settings.sound), settings.volume)
  }

  saveTemplate(template: Template): void {
    const { id, rules } = readTemplate(template)
    const now = Date.now()
    this.db
      .prepare(
        `
      INSERT INTO templates (id, name, rules_json, created_at_ms, updated_at_ms)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET
          name = excluded.name,
          rules_json = excluded.rules_json,
          updated_at_ms = max(templates.updated_at_ms, excluded.updated_at_ms)
    `,
      )
      .run(id, rules.name, json(rules), now, now)
  }

  deleteTemplate(id: string): void {
    this.db.prepare('DELETE FROM templates WHERE id = ?').run(id)
  }

  deleteGame(id: string): void {
    const row = this.db.prepare('SELECT phase FROM games WHERE id = ?').get(id)
    if (!row) return
    if (row.phase !== 'draft' && row.phase !== 'completed') {
      throw new Error('Удалить можно только черновик или завершённую игру')
    }
    this.db.prepare('DELETE FROM games WHERE id = ?').run(id)
  }

  receipt(gameId: string, commandId: string): Applied | null {
    const row = this.receiptRow(gameId, commandId)
    return row ? decode<Applied>(row.response_json) : null
  }

  private receiptRow(gameId: string, commandId: string) {
    return this.db
      .prepare(
        `
      SELECT request_json, response_json FROM command_receipts
      WHERE game_id = ? AND command_id = ?
    `,
      )
      .get(gameId, commandId)
  }

  execute(
    cmd: Command,
    mutate: (current: Game | null) => {
      game: Game
      result: Record<string, unknown>
    },
  ): Applied {
    return this.transaction('BEGIN IMMEDIATE', () => {
      const request = json(cmd)
      const existing = this.receiptRow(cmd.gameId, cmd.commandId)
      if (existing) {
        if (existing.request_json !== request) {
          throw new Error('Этот идентификатор команды уже использован для другого запроса')
        }
        return decode<Applied>(existing.response_json)
      }

      const row = this.gameRow(cmd.gameId)
      const current = row ? decode<Game>(row.state_json) : null
      if (current?.phase === 'completed') throw new Error('Итоги игры уже сохранены')
      const previousRevision = current?.revision ?? 0
      const { game, result } = mutate(current)
      if (game.id !== cmd.gameId) throw new Error('Команда изменила идентификатор игры')

      const next = { ...game, revision: previousRevision + 1 }
      const response: Applied = {
        type: 'applied',
        gameId: cmd.gameId,
        commandId: cmd.commandId,
        revision: next.revision,
        result,
      }
      const updatedAt = Math.max(
        Date.now(),
        Number(row?.updated_at_ms ?? 0),
        game.createdAt,
        game.startedAt ?? 0,
        game.endedAt ?? 0,
        game.completedAt ?? 0,
      )
      if (current) this.updateGame(next, updatedAt, previousRevision)
      else this.insertGame(next, game.rules, updatedAt)

      this.db
        .prepare(
          `
        INSERT INTO command_receipts (
          game_id, command_id, request_json, response_json, resulting_revision, created_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
        )
        .run(cmd.gameId, cmd.commandId, request, json(response), response.revision, updatedAt)
      return response
    })
  }

  private gameRow(id: string) {
    return this.db
      .prepare(
        `
      SELECT state_json, initial_rules_json, updated_at_ms FROM games WHERE id = ?
    `,
      )
      .get(id)
  }

  private updateGame(game: Game, updatedAt: number, previousRevision: number): void {
    const result = this.db
      .prepare(
        `
      UPDATE games
      SET title = ?, phase = ?, revision = ?, state_json = ?, updated_at_ms = ?,
          started_at_ms = ?, completed_at_ms = ?
      WHERE id = ? AND revision = ?
    `,
      )
      .run(
        game.title,
        game.phase,
        game.revision,
        json(game),
        updatedAt,
        game.startedAt,
        game.completedAt,
        game.id,
        previousRevision,
      )
    if (result.changes !== 1) throw new Error('Версия игры изменилась во время записи')
  }

  private insertGame(game: Game, initialRules: Rules, updatedAt: number): void {
    this.db
      .prepare(
        `
      INSERT INTO games (
        id, title, phase, revision, initial_rules_json, state_json, created_at_ms,
        updated_at_ms, started_at_ms, completed_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        game.id,
        game.title,
        game.phase,
        game.revision,
        json(initialRules),
        json(game),
        game.createdAt,
        updatedAt,
        game.startedAt,
        game.completedAt,
      )
  }

  checkpoint(game: Game): void {
    const nextClock = game.clock
    if (!nextClock?.running) return
    this.transaction('BEGIN IMMEDIATE', () => {
      const row = this.gameRow(game.id)
      if (!row) return
      const current = decode<Game>(row.state_json)
      const clock = current.clock
      if (
        current.phase !== 'playing' ||
        game.revision !== current.revision ||
        !clock?.running ||
        nextClock.index !== clock.index ||
        nextClock.savedAt <= clock.savedAt
      )
        return
      this.updateGame(
        {
          ...current,
          clock: {
            ...clock,
            remainingMs: nextClock.remainingMs,
            savedAt: nextClock.savedAt,
            warned: clock.warned || nextClock.warned,
          },
        },
        Math.max(Number(row.updated_at_ms), nextClock.savedAt),
        game.revision,
      )
    })
  }

  recover(now: number): void {
    this.transaction('BEGIN IMMEDIATE', () => {
      const game = this.active()
      if (game?.phase !== 'playing' || !game.clock?.running) return
      const row = this.gameRow(game.id)
      const clock = { ...game.clock, running: false, savedAt: now }
      this.updateGame(
        { ...game, clock, revision: game.revision + 1 },
        Math.max(Number(row?.updated_at_ms ?? 0), now),
        game.revision,
      )
    })
  }

  exportData(): object {
    return this.transaction('BEGIN', () => ({
      format: 'poker-ss',
      formatVersion: 1,
      templates: this.templates(),
      games: this.completedRows().map((row) => ({
        game: decode<Game>(row.state_json),
        initialRules: decode<Rules>(row.initial_rules_json),
      })),
    }))
  }

  importData(data: unknown): void {
    const backup = readBackup(data)
    this.transaction('BEGIN IMMEDIATE', () => {
      for (const template of backup.templates) {
        const row = this.db.prepare('SELECT rules_json FROM templates WHERE id = ?').get(template.id)
        if (!row) this.saveTemplate(template)
        else if (row.rules_json !== json(template.rules)) {
          throw new Error(`У сохранённой игры «${template.rules.name}» совпал идентификатор`)
        }
      }
      for (const { game, initialRules } of backup.games) {
        const row = this.gameRow(game.id)
        if (!row) this.insertGame(game, initialRules, game.completedAt ?? game.createdAt)
        else if (row.state_json !== json(game) || row.initial_rules_json !== json(initialRules)) {
          throw new Error(`У игры «${game.title}» совпал идентификатор`)
        }
      }
    })
  }
}
