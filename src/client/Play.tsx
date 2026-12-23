import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  Check,
  CircleDollarSign,
  Ellipsis,
  Flag,
  History,
  List,
  LoaderCircle,
  Pause,
  Pencil,
  Play as PlayIcon,
  Plus,
  SkipBack,
  SkipForward,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { bank, paid, place, rebuys } from '../domain/game.ts'
import type { Game, Level, Send } from '../shared/types.ts'
import { BankArt } from './BankArt.tsx'
import { Blinds, clockText, useClock } from './TV.tsx'
import { rub } from './utils.ts'
import './play.css'

type PlayProps = {
  game: Game
  send: Send
  remote: boolean
  connected: boolean
  onEdit: () => void
  sound: boolean
  onSound: () => void
}

type DialogState =
  | { kind: 'schedule' | 'journal' | 'finish' }
  | { kind: 'player' | 'out'; playerId: string }
  | { kind: 'restore'; actionId: string }

const gaugeTicks = Array.from({ length: 121 }, (_, index) => {
  const angle = ((147 + index * 2.05) * Math.PI) / 180
  const inner = index % 10 === 0 ? 205 : 215
  return {
    x1: 240 + Math.cos(angle) * inner,
    y1: 238 + Math.sin(angle) * inner,
    x2: 240 + Math.cos(angle) * 229,
    y2: 238 + Math.sin(angle) * 229,
  }
})

function Dial({
  time,
  fraction,
  level,
  next,
  number,
}: {
  time: number
  fraction: number
  level?: Level
  next?: Level
  number: number
}) {
  const reduced = useReducedMotion()
  return (
    <div className="ps-dial">
      <svg viewBox="0 0 480 365" className="ps-gauge" aria-hidden="true">
        <path d="M66 351 A207 207 0 1 1 414 351" fill="none" stroke="#343838" />
        {gaugeTicks.map((tick, index) => (
          <line
            key={index}
            {...tick}
            stroke={index / gaugeTicks.length < fraction ? 'var(--lime)' : '#444946'}
            strokeWidth={index % 10 === 0 ? 3.5 : 2.5}
            strokeLinecap="round"
          />
        ))}
      </svg>
      <motion.div
        key={level?.id ?? 'stopped'}
        className="ps-dial-label"
        initial={{ opacity: reduced ? 1 : 0.65 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      >
        <div className="ps-eyebrow">{level?.rest ? 'Перерыв' : `Уровень ${number}`}</div>
        <div className="ps-digits">{clockText(time)}</div>
        <div className="ps-blinds">
          <Blinds level={level?.rest ? next : level} />
        </div>
        <div className="ps-next">
          {level?.rest ? (
            next ? (
              'Следующие блайнды'
            ) : (
              'Последний интервал'
            )
          ) : next ? (
            next.rest ? (
              'Далее перерыв'
            ) : (
              <>
                Далее <Blinds level={next} />
              </>
            )
          ) : (
            'Последний уровень'
          )}
        </div>
      </motion.div>
    </div>
  )
}

function PlayDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => {
      if (element?.open) element.close()
    }
  }, [])
  useEffect(() => {
    closeButton.current?.focus()
  }, [title])
  return (
    <dialog
      ref={dialog}
      className="ps-dialog"
      aria-labelledby="ps-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const box = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          onClose()
      }}
    >
      <div className="ps-dialog-head">
        <h2 id="ps-dialog-title">{title}</h2>
        <button
          type="button"
          className="ps-icon"
          ref={closeButton}
          autoFocus
          aria-label="Закрыть"
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export function Play({ game, send, remote, connected, onEdit, sound, onSound }: PlayProps) {
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [flash, setFlash] = useState<string | null>(null)
  const anchor = useRef<HTMLElement | null>(null)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const statusHeading = useRef<HTMLHeadingElement>(null)
  const pendingRef = useRef(new Set<string>())
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reduced = useReducedMotion()
  const time = useClock(game.clock, connected)
  const roundIndex = game.rounds.length - 1
  const round = game.rounds[roundIndex]
  const stage = game.rules.stages.find((item) => item.id === round?.stageId)
  const clockIndex = game.clock?.index ?? 0
  const levels = stage?.levels ?? []
  const current = levels[clockIndex]
  const next = levels[clockIndex + 1]
  const levelNumber = levels.slice(0, clockIndex + 1).filter((level) => !level.rest).length
  const fraction = Math.min(1, time / (Math.max(1, current?.min ?? 1) * 60_000))
  const playing = game.phase === 'playing' && Boolean(stage)
  const allActions = game.rounds.flatMap((entry, index) => entry.actions.map((action) => ({ action, index })))
  const undone = new Set(
    allActions.filter(({ action }) => action.type === 'undo').map(({ action }) => action.targetId),
  )
  const activeActions = allActions.filter(({ action }) => action.type !== 'undo' && !undone.has(action.id))
  const outsiders = new Map(
    activeActions
      .filter(({ action, index }) => index === roundIndex && action.type === 'out')
      .map(({ action }) => [action.playerId, action]),
  )
  const activeCount = game.players.length - outsiders.size
  const winner = activeCount === 1 ? game.players.find((player) => !outsiders.has(player.id)) : undefined
  const finalStage = roundIndex === game.rules.stages.length - 1
  const finishLabel = finalStage ? 'Завершить игру' : 'Завершить этап'
  const pool = bank(game)
  const buys = activeActions.filter(({ action }) => action.type === 'buy').length
  const rebuyCount = activeActions.filter(({ action }) => action.type === 'rebuy').length
  const availableRebuy = Boolean(stage?.rebuys)
  const cutoff = Boolean(
    availableRebuy &&
      stage?.until &&
      (levelNumber > stage.until ||
        (current?.rest && levelNumber === stage.until) ||
        (!game.clock?.running && time === 0 && !next && levelNumber === stage.until)),
  )
  const rebuyLabel = !availableRebuy
    ? 'Ребаи отключены'
    : cutoff
      ? 'Период ребаев окончен'
      : stage?.until
        ? `Ребаи до конца ${stage.until}-го уровня`
        : 'Ребаи открыты'

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current)
    },
    [],
  )
  useEffect(() => {
    if (playing || !dialog) return
    setDialog(null)
    statusHeading.current?.focus()
  }, [playing, dialog])

  const open = (event: MouseEvent<HTMLButtonElement>, value: DialogState) => {
    anchor.current = event.currentTarget
    setNotice('')
    setDialog(value)
  }
  const close = () => {
    setDialog(null)
    const previous = anchor.current
    requestAnimationFrame(() => {
      if (previous?.isConnected && !previous.matches(':disabled')) previous.focus()
      else listHeading.current?.focus()
    })
  }
  const command = async (type: string, payload: Record<string, unknown> = {}, key = 'clock') => {
    if (!connected) {
      setNotice('Нет связи. Команда не отправлена.')
      return false
    }
    if (pendingRef.current.has(key)) return false
    setNotice('')
    pendingRef.current.add(key)
    setPending(new Set(pendingRef.current))
    try {
      return await send(type, payload)
    } finally {
      pendingRef.current.delete(key)
      setPending(new Set(pendingRef.current))
    }
  }
  const rebuy = async (playerId: string) => {
    if (
      await command('rebuy.add', { playerId, expectedRebuyCount: rebuys(game, playerId) }, `rebuy:${playerId}`)
    ) {
      if (flashTimer.current) clearTimeout(flashTimer.current)
      setFlash(playerId)
      flashTimer.current = setTimeout(() => setFlash(null), 1_100)
    }
  }
  const jump = (index: number) => void command('timer.jump', { index })
  const wasRunning = Boolean(game.clock?.running)
  const clockBusy = pending.has('clock')
  const exhausted = !wasRunning && time === 0 && !next
  const toggle = () => void command(wasRunning ? 'timer.pause' : 'timer.resume', { intervalId: current?.id })
  const status = !connected
    ? 'Нет связи'
    : winner
      ? 'Этап сыгран'
      : wasRunning
        ? current?.rest
          ? 'Перерыв'
          : 'Идёт игра'
        : exhausted
          ? 'Время вышло'
          : 'На паузе'

  if (!playing) {
    const message =
      game.phase === 'draft'
        ? 'Ожидание начала игры'
        : game.phase === 'between_stages'
          ? 'Ожидание следующего этапа'
          : 'Игра завершена'
    return (
      <section className="ps-waiting panel">
        <Flag size={28} aria-hidden="true" />
        <h2 ref={statusHeading} tabIndex={-1}>
          {message}
        </h2>
        {!connected && <p role="status">Нет связи</p>}
      </section>
    )
  }

  const clockControls = (
    <div className="ps-controls">
      <button
        type="button"
        className="ps-adjust"
        disabled={clockBusy || !game.clock || time === 0}
        onClick={() => void command('timer.adjust', { minutes: -1 })}
        aria-label="Уменьшить время на минуту"
      >
        −1<span> мин</span>
      </button>
      <button
        type="button"
        className="ps-icon"
        disabled={clockBusy || clockIndex <= 0}
        onClick={() => jump(clockIndex - 1)}
        aria-label="Предыдущий интервал"
        title="Предыдущий интервал"
      >
        <SkipBack size={18} fill="currentColor" />
      </button>
      {!remote && (
        <button
          type="button"
          className="primary ps-run"
          disabled={clockBusy || !game.clock || (!wasRunning && (time === 0 || activeCount < 2))}
          onClick={toggle}
        >
          {wasRunning ? <Pause size={20} fill="currentColor" /> : <PlayIcon size={20} fill="currentColor" />}
          {wasRunning ? 'Пауза' : 'Продолжить'}
        </button>
      )}
      <button
        type="button"
        className="ps-icon"
        disabled={clockBusy || !next}
        onClick={() => jump(clockIndex + 1)}
        aria-label="Следующий интервал"
        title="Следующий интервал"
      >
        <SkipForward size={18} fill="currentColor" />
      </button>
      <button
        type="button"
        className="ps-adjust"
        disabled={clockBusy || !game.clock}
        onClick={() => void command('timer.adjust', { minutes: 1 })}
        aria-label="Добавить минуту"
      >
        +1<span> мин</span>
      </button>
      {game.clock?.previous && (
        <button
          type="button"
          className="ps-icon"
          disabled={clockBusy}
          onClick={() => void command('timer.undo')}
          aria-label="Отменить переход уровня"
          title="Отменить переход уровня"
        >
          <Undo2 size={19} />
        </button>
      )}
    </div>
  )

  const schedule = (
    <div className="ps-schedule-list">
      {levels.map((level, index) => {
        const currentLevel = index === clockIndex
        const number = levels.slice(0, index + 1).filter((item) => !item.rest).length
        return (
          <div
            className={`ps-schedule-row${currentLevel ? ' ps-current-level' : ''}`}
            key={level.id}
            aria-current={currentLevel ? 'step' : undefined}
          >
            <strong>{level.rest ? 'Перерыв' : `Уровень ${number}`}</strong>
            <span>{level.rest ? '—' : <Blinds level={level} />}</span>
            <span>{level.min} мин</span>
            <button
              type="button"
              className="ps-icon"
              disabled={currentLevel || clockBusy}
              aria-label={`Перейти к интервалу ${index + 1}`}
              title="Перейти к интервалу"
              onClick={() => jump(index)}
            >
              <PlayIcon size={16} />
            </button>
          </div>
        )
      })}
    </div>
  )

  const roster = (
    <section className="panel ps-roster" aria-labelledby="ps-players">
      <header className="ps-section-head">
        <h2 id="ps-players" ref={listHeading} tabIndex={-1}>
          Игроки
        </h2>
        <span className="ps-count">
          {activeCount} из {game.players.length}
        </span>
        <button type="button" className="ps-quiet" onClick={(event) => open(event, { kind: 'journal' })}>
          <History size={17} />
          Действия
        </button>
      </header>
      {winner && (
        <motion.div
          className="ps-winner"
          role="status"
          initial={{ opacity: reduced ? 1 : 0.55, y: reduced ? 0 : 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
        >
          <Trophy aria-hidden="true" size={17} />
          <span>
            Победитель этапа — <strong>{winner.name}</strong>
          </span>
        </motion.div>
      )}
      <ul className="ps-players">
        {game.players.map((player, index) => {
          const isOut = outsiders.has(player.id)
          const rank = place(game, player.id, roundIndex)
          const count = rebuys(game, player.id)
          const purchasing = pending.has(`rebuy:${player.id}`)
          return (
            <li
              key={player.id}
              className={`ps-player${isOut ? ' ps-player-out' : ''}${flash === player.id ? ' ps-player-flash' : ''}`}
            >
              <span className="ps-avatar" data-tone={index % 6} aria-hidden="true">
                {Array.from(player.name.trim())[0]?.toLocaleUpperCase('ru')}
              </span>
              <div className="ps-player-meta">
                <strong title={player.name}>{player.name}</strong>
                <small>
                  {rub(paid(game, player.id))}
                  {count > 0 && <span title="Количество ребаев"> · ×{count}</span>}
                </small>
              </div>
              {rank !== null && <span className="ps-place">{rank}-е место</span>}
              {!isOut && rank === null && availableRebuy && (
                <button
                  type="button"
                  className="ps-rebuy"
                  aria-disabled={purchasing}
                  aria-busy={purchasing}
                  onClick={() => void rebuy(player.id)}
                  aria-label={`Ребай · ${player.name}`}
                >
                  {purchasing ? (
                    <LoaderCircle className="ps-spin" size={16} aria-hidden="true" />
                  ) : flash === player.id ? (
                    <Check size={16} aria-hidden="true" />
                  ) : (
                    <Plus size={16} aria-hidden="true" />
                  )}
                  Ребай
                </button>
              )}
              <button
                type="button"
                className="ps-icon ps-player-menu"
                onClick={(event) => open(event, { kind: 'player', playerId: player.id })}
                aria-label={`Действия · ${player.name}`}
                aria-haspopup="dialog"
              >
                <Ellipsis size={20} />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )

  const selected =
    dialog && 'playerId' in dialog ? game.players.find((player) => player.id === dialog.playerId) : undefined
  const restoreAction =
    dialog?.kind === 'restore'
      ? activeActions.find(
          ({ action, index }) => index === roundIndex && action.type === 'out' && action.id === dialog.actionId,
        )?.action
      : undefined
  const restored = restoreAction && game.players.find((player) => player.id === restoreAction.playerId)
  const draftWithoutOut = restoreAction
    ? {
        ...game,
        rounds: game.rounds.map((entry, index) =>
          index === roundIndex
            ? { ...entry, actions: entry.actions.filter((action) => action.id !== restoreAction.id) }
            : entry,
        ),
      }
    : null
  const restoredPlaces = draftWithoutOut
    ? game.players.flatMap((player) => {
        const before = place(game, player.id, roundIndex)
        const after = place(draftWithoutOut, player.id, roundIndex)
        return before !== after ? [{ player, before, after }] : []
      })
    : []
  const timerSummary = (
    <>
      <span>{current?.rest ? 'Перерыв' : `Уровень ${levelNumber}`}</span>
      <span aria-hidden="true"> · </span>
      <Blinds level={current?.rest ? next : current} />
    </>
  )

  return (
    <section className={`ps-play${remote ? ' ps-remote' : ''}`}>
      {!remote && (
        <header className="ps-play-heading">
          <h1>{game.title}</h1>
          <span className="ps-badge" data-live={wasRunning && connected}>
            {status}
          </span>
          <div className="ps-heading-actions">
            <button type="button" className="ps-quiet" onClick={(event) => open(event, { kind: 'schedule' })}>
              <List size={18} />
              Структура
            </button>
            <button type="button" onClick={(event) => open(event, { kind: 'finish' })}>
              <Flag size={17} />
              {finishLabel}
            </button>
          </div>
        </header>
      )}
      <div className="ps-dashboard">
        {!remote && (
          <section className="panel ps-clock">
            <header className="ps-clock-head">
              <span className="ps-count">
                Этап {roundIndex + 1} / {game.rules.stages.length}
              </span>
              <strong title={stage?.title}>{stage?.title}</strong>
              <button
                type="button"
                className="ps-icon ps-quiet"
                aria-label="Звук таймера"
                aria-pressed={sound}
                title={sound ? 'Выключить звук' : 'Включить звук'}
                onClick={onSound}
              >
                {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
              </button>
            </header>
            <Dial time={time} fraction={fraction} level={current} next={next} number={levelNumber} />
            {clockControls}
            <footer className="ps-rebuy-rule">
              <span className={cutoff ? 'ps-note' : undefined}>
                <CircleDollarSign size={17} />
                {rebuyLabel}
              </span>
              {availableRebuy && stage && (
                <span>
                  {rub(stage.rebuy)} · {stage.chips.toLocaleString('ru-RU')} фишек
                </span>
              )}
            </footer>
          </section>
        )}
        <div className="ps-side">
          {remote ? (
            <header className="ps-remote-top panel">
              <div className="ps-remote-clock">
                <div className="ps-remote-time">
                  <strong className="ps-digits">{clockText(time)}</strong>
                  <small>{timerSummary}</small>
                </div>
                <button
                  type="button"
                  className="primary ps-icon"
                  disabled={clockBusy || !game.clock || (!wasRunning && (time === 0 || activeCount < 2))}
                  aria-label={wasRunning ? 'Пауза' : 'Продолжить'}
                  onClick={toggle}
                >
                  {wasRunning ? (
                    <Pause size={20} fill="currentColor" />
                  ) : (
                    <PlayIcon size={19} fill="currentColor" />
                  )}
                </button>
                <button
                  type="button"
                  className="ps-icon"
                  onClick={(event) => open(event, { kind: 'schedule' })}
                  aria-label="Управление таймером"
                  aria-haspopup="dialog"
                >
                  <List size={20} />
                </button>
              </div>
              <div className="ps-remote-bank">
                <div>
                  <small>Общий банк</small>
                  <strong>{rub(pool)}</strong>
                </div>
                <span className="ps-badge" data-live={wasRunning && connected}>
                  {status}
                </span>
              </div>
              <div className={`ps-remote-rule${cutoff ? ' ps-note' : ''}`}>
                <span>{rebuyLabel}</span>
                {availableRebuy && stage && (
                  <span>
                    {rub(stage.rebuy)} · {stage.chips.toLocaleString('ru-RU')} фишек
                  </span>
                )}
              </div>
            </header>
          ) : (
            <section className="panel ps-bank">
              <BankArt />
              <span>Общий банк</span>
              <strong>
                <motion.span key={pool} initial={{ opacity: reduced ? 1 : 0.62 }} animate={{ opacity: 1 }}>
                  {rub(pool)}
                </motion.span>
              </strong>
              <small>
                Баи <b>{buys}</b>
                <i />
                Ребаи <b>{rebuyCount}</b>
              </small>
            </section>
          )}
          {roster}
        </div>
      </div>
      {notice && !dialog && (
        <p className="ps-notice" role="status">
          {notice}
        </p>
      )}
      {!remote && (
        <section className="panel ps-structure">
          <header className="ps-section-head">
            <h2>Структура этапа</h2>
            <button type="button" className="ps-quiet" onClick={onEdit}>
              <Pencil size={16} />
              Изменить
            </button>
          </header>
          {schedule}
        </section>
      )}
      {dialog && (
        <PlayDialog
          onClose={close}
          title={
            dialog.kind === 'schedule'
              ? 'Структура этапа'
              : dialog.kind === 'journal'
                ? 'Действия за игру'
                : dialog.kind === 'finish'
                  ? `${finishLabel}?`
                  : dialog.kind === 'out'
                    ? 'Подтвердить вылет'
                    : dialog.kind === 'restore'
                      ? 'Вернуть игрока?'
                      : (selected?.name ?? 'Игрок')
          }
        >
          {notice && (
            <p className="ps-notice" role="status">
              {notice}
            </p>
          )}
          {dialog.kind === 'schedule' && (
            <>
              <p className="ps-dialog-info">
                {stage?.title} · {timerSummary}
              </p>
              {remote && clockControls}
              {schedule}
              {!remote && (
                <div className="ps-dialog-actions">
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      onEdit()
                    }}
                  >
                    <Pencil size={16} />
                    Изменить будущие уровни
                  </button>
                </div>
              )}
            </>
          )}
          {dialog.kind === 'finish' && (
            <>
              <p>
                {finalStage ? `Откроется расчёт выплат. ` : `Этап «${stage?.title}» завершится. `}Места выбывших
                игроков сохранятся.
              </p>
              <div className="ps-dialog-actions">
                <button type="button" onClick={close}>
                  Отмена
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={pending.has('finish')}
                  onClick={async () => {
                    if (await command('stage.finish', {}, 'finish')) close()
                  }}
                >
                  {finishLabel}
                </button>
              </div>
            </>
          )}
          {dialog.kind === 'player' &&
            selected &&
            (() => {
              const out = outsiders.get(selected.id)
              const rank = place(game, selected.id, roundIndex)
              return (
                <>
                  <p>
                    Взносы за игру — {rub(paid(game, selected.id))}. {rank !== null && `${rank}-е место.`}
                  </p>
                  <div className="ps-dialog-actions">
                    {out ? (
                      <button type="button" onClick={() => setDialog({ kind: 'restore', actionId: out.id })}>
                        <Undo2 size={17} />
                        Вернуть в игру
                      </button>
                    ) : rank === null ? (
                      <button
                        type="button"
                        className="danger"
                        onClick={() => setDialog({ kind: 'out', playerId: selected.id })}
                      >
                        Отметить вылет
                      </button>
                    ) : null}
                  </div>
                </>
              )
            })()}
          {dialog.kind === 'out' &&
            selected &&
            (() => {
              const eligible = !outsiders.has(selected.id) && place(game, selected.id, roundIndex) === null
              return (
                <>
                  <p>
                    {eligible ? (
                      <>
                        <b>{selected.name}</b> займёт {activeCount}-е место на этом этапе.
                      </>
                    ) : (
                      'Место игрока уже определено.'
                    )}
                  </p>
                  <div className="ps-dialog-actions">
                    <button type="button" onClick={close}>
                      Отмена
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={!eligible || pending.has('out')}
                      onClick={async () => {
                        if (await command('player.out', { playerId: selected.id }, 'out')) close()
                      }}
                    >
                      Подтвердить вылет
                    </button>
                  </div>
                </>
              )
            })()}
          {dialog.kind === 'restore' && (
            <>
              {restored ? (
                <>
                  <p>
                    <b>{restored.name}</b> вернётся в игру. Места после исправления
                  </p>
                  <ul className="ps-place-changes">
                    {restoredPlaces.map(({ player, before, after }) => (
                      <li key={player.id}>
                        <span>{player.name}</span>
                        <span>
                          {before === null ? 'В игре' : `${before}-е место`} →{' '}
                          {after === null ? 'В игре' : `${after}-е место`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p>Вылет уже отменён.</p>
              )}
              <div className="ps-dialog-actions">
                <button type="button" onClick={close}>
                  Отмена
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!restoreAction || pending.has('restore')}
                  onClick={async () => {
                    if (restoreAction && (await command('action.undo', { actionId: restoreAction.id }, 'restore')))
                      close()
                  }}
                >
                  Вернуть в игру
                </button>
              </div>
            </>
          )}
          {dialog.kind === 'journal' && (
            <Journal
              game={game}
              pending={pending}
              onUndo={(id) => void command('action.undo', { actionId: id }, id)}
              onRestore={(id) => setDialog({ kind: 'restore', actionId: id })}
            />
          )}
        </PlayDialog>
      )}
    </section>
  )
}

function Journal({
  game,
  pending,
  onUndo,
  onRestore,
}: {
  game: Game
  pending: ReadonlySet<string>
  onUndo: (id: string) => void
  onRestore?: (id: string) => void
}) {
  const allActions = game.rounds.flatMap((entry, index) => entry.actions.map((action) => ({ action, index })))
  const undone = new Set(
    allActions.filter(({ action }) => action.type === 'undo').map(({ action }) => action.targetId),
  )
  const journal = allActions.filter(({ action }) => action.type === 'rebuy' || action.type === 'out').reverse()
  if (!journal.length) return <p>Ребаи и вылеты появятся здесь.</p>
  return (
    <ul className="ps-journal">
      {journal.map(({ action, index }) => {
        const canceled = undone.has(action.id)
        const isRebuy = action.type === 'rebuy'
        const name = game.players.find((player) => player.id === action.playerId)?.name
        const rowStage = game.rules.stages.find((item) => item.id === game.rounds[index]?.stageId)
        return (
          <li key={action.id}>
            <span>
              <strong>
                {name} · {isRebuy ? `Ребай ${rub(action.amount)}` : 'Вылет'}
              </strong>
              <small>
                {rowStage?.title} ·{' '}
                {new Date(action.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
              </small>
            </span>
            {canceled ? (
              <small>Отменено</small>
            ) : isRebuy ? (
              <button type="button" disabled={pending.has(action.id)} onClick={() => onUndo(action.id)}>
                Отменить
              </button>
            ) : (
              onRestore &&
              index === game.rounds.length - 1 && (
                <button type="button" onClick={() => onRestore(action.id)}>
                  Вернуть
                </button>
              )
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function JournalButton({ game, send }: { game: Game; send: Send }) {
  const [shown, setShown] = useState(false)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const button = useRef<HTMLButtonElement>(null)
  const undo = async (id: string) => {
    if (pending.size) return
    setPending(new Set([id]))
    try {
      await send('action.undo', { actionId: id })
    } finally {
      setPending(new Set())
    }
  }
  return (
    <>
      <button type="button" ref={button} aria-haspopup="dialog" onClick={() => setShown(true)}>
        <History size={17} />
        Действия
      </button>
      {shown && (
        <PlayDialog
          title="Действия за игру"
          onClose={() => {
            setShown(false)
            requestAnimationFrame(() => button.current?.focus())
          }}
        >
          <Journal game={game} pending={pending} onUndo={(id) => void undo(id)} />
        </PlayDialog>
      )}
    </>
  )
}
