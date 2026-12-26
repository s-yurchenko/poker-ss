import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, ChevronDown, History, Pencil, Play, Plus, Trash2, Trophy, Undo2, Users, X } from 'lucide-react'
import { bank, place } from '../domain/game.ts'
import type { Action, Game, Player, Send } from '../shared/types.ts'
import { fmt, rub, uid } from './utils.ts'
import { AwardPanel } from './Awards.tsx'
import './preparation.css'

type BonusFlush = () => Promise<boolean>
type Props = {
  game: Game
  send: Send
  onEdit: () => void
  onDiscard: () => void
  registerBonusFlush?: (flush: BonusFlush | null) => void
}

function bonusValue(value: string | undefined): number {
  return value?.trim() ? Number(value) : 0
}

function formatBonus(bonus: Record<string, number>): Record<string, string> {
  return Object.fromEntries(Object.entries(bonus).map(([id, value]) => [id, value ? String(value) : '']))
}

function actionText(action: Action, original?: Action): string {
  switch (action.type) {
    case 'buy':
      return 'Бай'
    case 'rebuy':
      return 'Ребай'
    case 'out':
      return 'Вылет'
    case 'undo':
      return original?.type === 'out' ? 'Отмена вылета' : 'Отмена ребая'
  }
}

export function Preparation(props: Props) {
  return <StagePreparation key={`${props.game.id}:${props.game.rounds.length}`} {...props} />
}

function StagePreparation({ game, send, onEdit, onDiscard, registerBonusFlush }: Props) {
  const [name, setName] = useState('')
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null)
  const [bonus, setBonus] = useState(() => formatBonus(game.bonus))
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [undoing, setUndoing] = useState<string | null>(null)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const bonusRevision = useRef(0)
  const savedBonusRevision = useRef(0)
  const persistedBonus = useRef(game.bonus)
  const attemptedBonusRevision = useRef(0)
  const latestFlush = useRef<BonusFlush>(async () => true)
  const draft = game.phase === 'draft'
  const stageIndex = game.rounds.length
  const stage = game.rules.stages[stageIndex]
  const currentBank = bank(game)
  const entryTotal = (stage?.price ?? 0) * game.players.length
  const projectedBank = currentBank + entryTotal
  const validBonus = (playerId: string) => {
    const value = bonusValue(bonus[playerId])
    return value >= 0 && Number.isSafeInteger((stage?.stack ?? 0) + value) && Number.isSafeInteger(value)
  }
  const invalidBonus = game.players.some((player) => !validBonus(player.id))

  function buildBonus(players: Player[]): Record<string, number> {
    return Object.fromEntries(
      players.flatMap((player) => {
        const value = validBonus(player.id)
          ? bonusValue(bonus[player.id])
          : (persistedBonus.current[player.id] ?? 0)
        return value ? [[player.id, value]] : []
      }),
    )
  }

  function run(type: string, payload: Record<string, unknown>, failure: string): Promise<boolean> {
    if (inFlight.current) return Promise.resolve(false)
    setBusy(true)
    setError('')
    setNotice('')
    const pending = Promise.resolve()
      .then(() => send(type, payload))
      .then((saved) => {
        if (!saved) setError(failure)
        return saved
      })
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : failure)
        return false
      })
      .finally(() => {
        inFlight.current = null
        setBusy(false)
      })
    inFlight.current = pending
    return pending
  }

  async function editPlayers(players: Player[]) {
    const revision = bonusRevision.current
    const next = buildBonus(players)
    const saved = await run(
      'draft.edit',
      { rules: game.rules, players, bonus: next },
      'Изменения состава не сохранены. Повторите действие.',
    )
    if (saved) {
      persistedBonus.current = next
      if (!invalidBonus) savedBonusRevision.current = revision
    }
    return saved
  }

  async function saveBonus() {
    const revision = bonusRevision.current
    attemptedBonusRevision.current = revision
    const next = buildBonus(game.players)
    const saved = await (draft
      ? run(
          'draft.edit',
          { rules: game.rules, players: game.players, bonus: next },
          'Бонусы не сохранены. Повторите действие.',
        )
      : run('stage.bonus', { bonus: next }, 'Бонусы не сохранены. Повторите действие.'))
    if (saved) {
      persistedBonus.current = next
      savedBonusRevision.current = revision
    }
    return saved
  }

  const needsSave = () =>
    game.players.some((player) => (persistedBonus.current[player.id] ?? 0) !== bonusValue(bonus[player.id]))
  const bonusChanged = needsSave()

  async function flushBonus(): Promise<boolean> {
    if (savedBonusRevision.current === bonusRevision.current) return true
    if (invalidBonus) return false
    if (inFlight.current) {
      if (!(await inFlight.current)) return false
      return latestFlush.current()
    }
    if (!needsSave()) return true
    return saveBonus()
  }

  useLayoutEffect(() => {
    latestFlush.current = flushBonus
  })
  useLayoutEffect(() => {
    registerBonusFlush?.(() => latestFlush.current())
    return () => registerBonusFlush?.(null)
  }, [registerBonusFlush])

  useEffect(() => {
    if (
      busy ||
      invalidBonus ||
      !bonusChanged ||
      attemptedBonusRevision.current === bonusRevision.current ||
      savedBonusRevision.current === bonusRevision.current
    )
      return
    const handle = window.setTimeout(() => {
      void latestFlush.current()
    }, 650)
    return () => window.clearTimeout(handle)
  }, [bonus, bonusChanged, busy, invalidBonus])

  async function addPlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    if (await editPlayers([...game.players, { id: uid(), name: trimmed }])) {
      setName('')
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  async function removePlayer(playerId: string) {
    if (await editPlayers(game.players.filter((player) => player.id !== playerId))) {
      setBonus((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== playerId)))
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }

  async function renamePlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!rename || !rename.name.trim()) return
    const row = event.currentTarget.closest('.prep-person')
    const name = rename.name.trim()
    const previous = game.players.find((player) => player.id === rename.id)
    if (
      name !== previous?.name &&
      !(await editPlayers(game.players.map((player) => (player.id === rename.id ? { ...player, name } : player))))
    )
      return
    setRename(null)
    requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.prep-rename-button')?.focus())
  }

  async function editRules() {
    if (await flushBonus()) onEdit()
  }

  async function undo(actionId: string) {
    if (await run('action.undo', { actionId }, 'Ребай не удалось отменить.')) {
      setUndoing(null)
      setNotice('Ребай отменён. Банк пересчитан.')
    }
  }

  if (!stage) return <p role="alert">Следующий этап не настроен.</p>

  const journal = game.rounds.flatMap((round, index) => round.actions.map((action) => ({ action, index })))
  const byId = new Map(journal.map(({ action }) => [action.id, action]))
  const cancelled = new Set(
    journal.filter(({ action }) => action.type === 'undo').map(({ action }) => action.targetId),
  )
  const playerNames = new Map(game.players.map((player) => [player.id, player.name]))

  return (
    <div className="prep">
      <div className="page-title row between prep-heading">
        <div>
          <p className="muted prep-context">{game.title}</p>
          <h1>{draft ? 'Подготовка игры' : 'Следующий этап'}</h1>
        </div>
        <button type="button" disabled={busy || invalidBonus} onClick={() => void editRules()}>
          <Pencil size={17} /> Настроить игру
        </button>
      </div>

      {error && (
        <p className="prep-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="prep-notice" role="status">
          {notice}
        </p>
      )}
      <div className="prep-layout">
        <section className="panel prep-players" aria-labelledby="prep-player-title">
          <div className="prep-panel-heading row between">
            <h2 id="prep-player-title">
              <Users size={20} /> Участники
            </h2>
            <span className="muted">{game.players.length}</span>
          </div>
          {draft && (
            <form className="prep-add-player" onSubmit={addPlayer}>
              <label htmlFor="prep-name" className="prep-sr">
                Имя участника
              </label>
              <input
                id="prep-name"
                ref={inputRef}
                placeholder="Имя участника"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <button type="submit" disabled={busy || !name.trim()}>
                <Plus size={18} /> Добавить
              </button>
            </form>
          )}
          {game.players.length === 0 ? (
            <p className="muted prep-empty">Для старта добавьте хотя бы двух участников.</p>
          ) : (
            <ul className="prep-roster">
              {game.players.map((player, index) => {
                const previousPlace = draft ? null : place(game, player.id)
                const valid = validBonus(player.id)
                return (
                  <li key={player.id}>
                    <div className="prep-person">
                      <span className="prep-avatar" aria-hidden="true">
                        {Array.from(player.name.trim())[0]?.toLocaleUpperCase('ru-RU')}
                      </span>
                      <div className="prep-person-text">
                        {draft && rename?.id === player.id ? (
                          <form
                            className="prep-rename"
                            onSubmit={renamePlayer}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') {
                                event.preventDefault()
                                setRename(null)
                              }
                            }}
                          >
                            <input
                              value={rename.name}
                              autoFocus
                              onFocus={(event) => event.currentTarget.select()}
                              aria-label={`Исправить имя участника ${player.name}`}
                              onChange={(event) => setRename({ id: player.id, name: event.currentTarget.value })}
                            />
                            <button
                              className="icon"
                              type="submit"
                              title="Сохранить имя"
                              aria-label="Сохранить имя"
                              disabled={busy || !rename.name.trim()}
                            >
                              <Check size={16} />
                            </button>
                            <button
                              className="icon"
                              type="button"
                              title="Отменить правку"
                              aria-label="Отменить правку"
                              onClick={() => setRename(null)}
                            >
                              <X size={15} />
                            </button>
                          </form>
                        ) : (
                          <div className="prep-player-name">
                            <strong>{player.name}</strong>
                            {draft && (
                              <button
                                className="icon prep-rename-button"
                                type="button"
                                title="Исправить имя"
                                aria-label={`Исправить имя участника ${player.name}`}
                                disabled={busy}
                                onClick={() => setRename({ id: player.id, name: player.name })}
                              >
                                <Pencil size={14} />
                              </button>
                            )}
                          </div>
                        )}
                        {!draft && (
                          <span className="prep-place muted">
                            {previousPlace === 1 && <Trophy size={13} aria-hidden="true" />}
                            {previousPlace ? `${previousPlace}-е место` : 'Место не определено'}
                          </span>
                        )}
                      </div>
                    </div>
                    <label className="prep-bonus">
                      <span>Бонус</span>
                      <input
                        type="number"
                        step={1}
                        min={0}
                        inputMode="numeric"
                        placeholder="0"
                        value={bonus[player.id] ?? ''}
                        aria-label={`Бонус участника ${player.name}, строка ${index + 1}`}
                        aria-invalid={!valid || undefined}
                        onChange={(event) => {
                          bonusRevision.current += 1
                          setBonus({ ...bonus, [player.id]: event.currentTarget.value })
                        }}
                      />
                    </label>
                    <span className="prep-stack">
                      <span className="muted">Выдать</span>
                      <strong>{valid ? fmt(stage.stack + bonusValue(bonus[player.id])) : '—'}</strong>
                    </span>
                    {draft && (
                      <button
                        type="button"
                        className="icon danger prep-remove"
                        disabled={busy}
                        aria-label={`Убрать участника ${player.name}`}
                        title={`Убрать ${player.name}`}
                        onClick={() => void removePlayer(player.id)}
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {invalidBonus && (
            <p className="prep-error" role="alert">
              Введите целое неотрицательное число фишек.
            </p>
          )}
        </section>

        <section className="panel prep-summary" aria-labelledby="prep-stage-title">
          <div className="prep-panel-heading">
            <p className="muted prep-context">
              Этап {stageIndex + 1} из {game.rules.stages.length}
            </p>
            <h2 id="prep-stage-title">{stage.title}</h2>
          </div>
          <dl className="prep-facts">
            <div>
              <dt>Вход с игрока</dt>
              <dd>{stage.price ? rub(stage.price) : 'Бесплатно'}</dd>
            </div>
            <div>
              <dt>Базовый стек</dt>
              <dd>{fmt(stage.stack)}</dd>
            </div>
            <div>
              <dt>Банк сейчас</dt>
              <dd>{rub(currentBank)}</dd>
            </div>
            <div>
              <dt>Баи при старте</dt>
              <dd>+{rub(entryTotal)}</dd>
            </div>
          </dl>
          <div className="prep-projection">
            <span>Банк после старта</span>
            <strong>{Number.isSafeInteger(projectedBank) ? rub(projectedBank) : '—'}</strong>
          </div>
          <button
            type="button"
            className="primary prep-start"
            disabled={busy || invalidBonus || game.players.length < 2 || !Number.isSafeInteger(projectedBank)}
            onClick={() =>
              void run(
                'stage.start',
                { bonus: buildBonus(game.players) },
                'Этап не начался. Проверьте данные и повторите.',
              )
            }
          >
            <Play size={18} /> Начать этап
          </button>
          {draft && (
            <button type="button" className="danger prep-discard" disabled={busy} onClick={onDiscard}>
              Отменить подготовку
            </button>
          )}
        </section>
      </div>

      {!draft && !!game.rules.awardTypes?.length && (
        <AwardPanel
          game={game}
          busy={busy}
          onSave={(awards) => run('stage.awards', { awards }, 'Награды не сохранены. Повторите действие.')}
        />
      )}

      {!draft && (
        <details className="panel prep-journal">
          <summary>
            <History size={19} /> Журнал действий <ChevronDown size={17} className="prep-journal-arrow" />
          </summary>
          {journal.length === 0 ? (
            <p className="muted prep-journal-empty">Действий пока нет.</p>
          ) : (
            <ol className="prep-journal-list">
              {journal
                .slice()
                .reverse()
                .map(({ action, index }) => {
                  const original = action.targetId ? byId.get(action.targetId) : undefined
                  const isCancelled = cancelled.has(action.id)
                  return (
                    <li key={action.id}>
                      <div>
                        <strong>
                          {actionText(action, original)} · {playerNames.get(action.playerId)}
                        </strong>
                        <span className="muted">
                          {game.rules.stages[index]?.title}
                          {isCancelled ? ' · Отменено' : ''}
                        </span>
                      </div>
                      {(action.type === 'buy' || action.type === 'rebuy') && (
                        <span className={isCancelled ? 'muted prep-crossed' : ''}>{rub(action.amount)}</span>
                      )}
                      {action.type === 'rebuy' &&
                        !isCancelled &&
                        (undoing === action.id ? (
                          <div className="prep-journal-actions">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void undo(action.id)}
                              className="danger"
                            >
                              Подтвердить отмену
                            </button>
                            <button type="button" disabled={busy} onClick={() => setUndoing(null)}>
                              Назад
                            </button>
                          </div>
                        ) : (
                          <button type="button" disabled={busy} onClick={() => setUndoing(action.id)}>
                            <Undo2 size={16} /> Отменить
                          </button>
                        ))}
                    </li>
                  )
                })}
            </ol>
          )}
        </details>
      )}
    </div>
  )
}
