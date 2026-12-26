import { randomUUID } from 'node:crypto'
import { apply, bank, createGame, place, remaining, settlement, tick } from '../domain/game.ts'
import { isDeepStrictEqual } from 'node:util'
import type { Board, Game, Command, Rules, Player } from '../shared/types.ts'
import type { Store } from './storage/store.ts'

export const nowMs = () => Math.floor(performance.timeOrigin + performance.now())

export function boardView(game: Game | null, shown: Game | null): Board {
  if (shown) {
    const { rows } = settlement(shown)
    return {
      status: 'results',
      title: shown.title,
      results: rows
        .map((row) => ({
          name: row.name,
          place: place(shown, row.playerId),
          payout: row.payout,
        }))
        .sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity)),
    }
  }
  if (!game || game.phase === 'draft') return { status: 'waiting' }
  const { clock, title, rules, rounds } = game
  if (game.phase === 'between_stages')
    return { status: 'between_stages', title, stage: rules.stages[rounds.length]?.title }
  if (!clock || game.phase !== 'playing') return { status: 'settlement', title }
  const stage = rules.stages[rounds.length - 1],
    { levels } = stage
  const level = levels[clock.index]
  const number = levels.slice(0, clock.index + 1).filter((l) => !l.rest).length
  return {
    status: 'playing',
    title,
    stage: stage.title,
    clock,
    level,
    number,
    next: levels[clock.index + 1],
    until: stage.rebuys ? stage.until : undefined,
    cutoff: stage.rebuys && (number > stage.until || (level.rest && number === stage.until)),
  }
}

function capture(game: Game, now: number) {
  if (!game.clock?.running) return
  const c = game.clock
  c.remainingMs = remaining(c, now)
  c.savedAt = now
}

function change(current: Game | null, cmd: Command, now: number) {
  const { payload, type, gameId } = cmd
  if (type === 'game.create') {
    if (current || cmd.expectedRevision !== 0) throw Error('Эта игра уже создана')
    const game = createGame(gameId, payload.rules as Rules, payload.players as Player[], now)
    return { game, result: { phase: game.phase } }
  }
  if (!current) throw Error('Игра уже закрыта')
  const g = current,
    stage = g.rules.stages[g.rounds.length - 1]
  if (g.phase === 'playing' && cmd.stageId !== stage.id) throw Error('Этап сменился. Проверьте действие.')
  if (cmd.expectedRevision !== g.revision) {
    // A concurrent pause or purchase need not invalidate an independent intent.
    const pause =
      type === 'timer.pause' && g.clock?.running && payload.intervalId === stage?.levels[g.clock.index]?.id
    const purchase = type === 'rebuy.add' && Number.isSafeInteger(payload.expectedRebuyCount)
    if (cmd.expectedRevision > g.revision || (!pause && !purchase))
      throw Error('Игра изменилась. Проверьте действие ещё раз.')
  }
  apply(g, cmd, now)
  capture(g, now)
  const result: Record<string, unknown> = { phase: g.phase, bankRub: bank(g) }
  if (type === 'rebuy.add') {
    const a = g.rounds.at(-1)!.actions.at(-1)!
    Object.assign(result, {
      amountRub: a.amount,
      actionId: a.id,
      playerId: a.playerId,
      name: g.players.find((p) => p.id === a.playerId)?.name,
    })
  }
  return { game: g, result }
}

export class Table {
  db: Store
  game: Game | null
  shown: Game | null = null
  restored = false
  lastCheckpoint = 0
  constructor(db: Store) {
    this.db = db
    db.recover(nowMs())
    this.game = db.active()
    this.restored = !!this.game && this.game.phase !== 'draft'
  }
  execute(cmd: Command, now: number) {
    const response = this.db.execute(cmd, (current) => {
      const next = change(current, cmd, now)
      const { game } = next
      // Link only the running copy. Completed games are independent, including in old backups.
      if (cmd.type === 'game.create' && cmd.payload.sourceId !== undefined) {
        const source = this.db.templates().find((t) => t.id === cmd.payload.sourceId)
        if (!source || !isDeepStrictEqual(source.rules, game.rules))
          throw Error('Правила игры изменились. Откройте «Игры» и запустите её заново.')
        game.sourceId = source.id
      }
      if ((cmd.type === 'draft.edit' || cmd.type === 'rules.edit') && cmd.payload.saveForFuture === true) {
        game.sourceId ??= randomUUID()
        this.db.saveTemplate({ id: game.sourceId, rules: game.rules })
      }
      if (game.phase === 'completed') delete game.sourceId
      return next
    })
    if (this.game?.id !== response.gameId || response.revision > this.game.revision) {
      this.game = this.db.active()
      this.restored = false
      if (cmd.type !== 'game.complete') this.shown = null
    }
    return response
  }
  advance(now: number, force = false): 'changed' | 'warn' | undefined {
    const g = this.game,
      clock = g?.clock
    if (!g || !clock?.running) return
    const left = remaining(clock, now)
    if (left === 0) {
      this.db.execute(
        {
          gameId: g.id,
          type: 'clock.elapsed',
          commandId: randomUUID(),
          payload: {},
          expectedRevision: g.revision,
        },
        (current) => {
          if (!current || current.revision !== g.revision || !tick(current, now))
            throw Error('Таймер уже изменился')
          capture(current, now)
          return { game: current, result: {} }
        },
      )
      this.game = this.db.active()
      return 'changed'
    }
    const warn = left <= 10000 && !clock.warned
    if (force || warn || now - this.lastCheckpoint >= 1000) {
      const next = { ...clock, warned: warn || clock.warned, remainingMs: left, savedAt: now }
      this.db.checkpoint({ ...g, clock: next })
      g.clock = next
      this.lastCheckpoint = now
      if (warn) return 'warn'
    }
  }
}
