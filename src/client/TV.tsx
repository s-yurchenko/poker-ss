import { useEffect, useRef, useState } from 'react'
import { Flag, Maximize, Minimize, Trophy, WifiOff } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { remaining } from '../domain/game.ts'
import type { Board, ClockPoint, Level } from '../shared/types.ts'
import { fmt, rub } from './utils.ts'
import './play.css'

export function clockText(value: number) {
  const seconds = Math.max(0, Math.ceil(value / 1_000))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

export function Blinds({ level }: { level?: Level }) {
  return level ? (
    <>
      {fmt(level.sb)} <span className="ps-blinds-separator">/</span> {fmt(level.bb)}
    </>
  ) : (
    <>—</>
  )
}

export function useClock(clock: ClockPoint | null | undefined, connected: boolean) {
  const [now, setNow] = useState(() => performance.now())
  const disconnectedAt = useRef<number | null>(null)
  useEffect(() => {
    if (!connected) {
      disconnectedAt.current = performance.now()
      setNow(disconnectedAt.current)
      return
    }
    disconnectedAt.current = null
    setNow(performance.now())
    if (!clock?.running) return
    const interval = setInterval(() => setNow(performance.now()), 100)
    return () => clearInterval(interval)
  }, [clock?.running, connected])
  return clock ? remaining(clock, Math.max(clock.savedAt, connected ? now : (disconnectedAt.current ?? now))) : 0
}

export function TV({ board, connected }: { board: Board; connected: boolean }) {
  const screen = useRef<HTMLElement>(null)
  const priorCutoff = useRef(Boolean(board.cutoff))
  const [cutoffNotice, setCutoffNotice] = useState(false)
  const [full, setFull] = useState(Boolean(document.fullscreenElement))
  const [fullFailed, setFullFailed] = useState(false)
  const motionReduced = useReducedMotion()
  const seconds = useClock(board.clock, connected)
  const playing = board.status === 'playing' && board.clock && board.level
  const winner = board.results?.find((row) => row.place === 1)
  const ratio = Math.min(1, seconds / (Math.max(1, board.level?.min ?? 1) * 60_000))
  const stopped = !board.clock?.running && seconds === 0 && !board.next
  const cutoff =
    board.status === 'playing' && Boolean(board.cutoff || (board.until && board.until === board.number && stopped))
  useEffect(() => {
    const changed = cutoff && !priorCutoff.current
    priorCutoff.current = cutoff
    if (!changed) {
      setCutoffNotice(false)
      return
    }
    setCutoffNotice(true)
    const timeout = setTimeout(() => setCutoffNotice(false), 3_000)
    return () => clearTimeout(timeout)
  }, [cutoff])
  useEffect(() => {
    const update = () => setFull(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  const toggleFull = async () => {
    setFullFailed(false)
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (screen.current?.requestFullscreen) await screen.current.requestFullscreen()
      else setFullFailed(true)
    } catch {
      setFullFailed(true)
    }
  }

  return (
    <main className="ps-tv" ref={screen}>
      <button
        type="button"
        className="ps-icon ps-tv-full"
        aria-label={full ? 'Выйти из полноэкранного режима' : 'На весь экран'}
        title={full ? 'Выйти из полноэкранного режима' : 'На весь экран'}
        onClick={() => void toggleFull()}
      >
        {full ? <Minimize size={21} /> : <Maximize size={21} />}
      </button>
      {fullFailed && (
        <p className="ps-tv-feedback" role="status">
          Полноэкранный режим недоступен. Разверните окно браузера.
        </p>
      )}
      {!connected && (
        <p className="ps-tv-connection" role="status">
          <WifiOff size={20} /> Нет связи · последние данные
        </p>
      )}
      {playing ? (
        <div className="ps-tv-game">
          <div className="ps-tv-overline">
            <strong>{board.stage || board.title}</strong>
            <span className="ps-tv-divider" aria-hidden="true">
              /
            </span>
            <span>{board.level?.rest ? 'Перерыв' : `Уровень ${board.number ?? 1}`}</span>
          </div>
          <motion.div
            key={board.clock?.index ?? 0}
            initial={{ opacity: motionReduced ? 1 : 0.65 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.22 }}
            className="ps-tv-clock"
          >
            <div className="ps-tv-label">
              {stopped
                ? 'Время вышло'
                : !board.clock?.running
                  ? 'Пауза'
                  : board.level?.rest
                    ? 'До продолжения'
                    : 'До конца уровня'}
            </div>
            <div className="ps-digits ps-tv-digits">{clockText(seconds)}</div>
          </motion.div>
          <div className="ps-tv-stakes">
            {board.level?.rest && board.next && (
              <div className="ps-tv-label">
                Следующий уровень {board.number === undefined ? '' : board.number + 1}
              </div>
            )}
            <div className="ps-tv-blinds">
              <Blinds level={board.level?.rest ? board.next : board.level} />
            </div>
          </div>
          <div className="ps-tv-footer">
            {cutoff ? 'Период ребаев окончен' : board.until ? `Ребаи до конца ${board.until}-го уровня` : ''}
          </div>
          {cutoffNotice && (
            <motion.div
              className="ps-tv-cutoff"
              role="status"
              initial={{ opacity: motionReduced ? 1 : 0 }}
              animate={{ opacity: 1 }}
            >
              Период ребаев окончен
            </motion.div>
          )}
          <div
            className="ps-tv-progress"
            role="progressbar"
            aria-label="Остаток времени"
            aria-valuenow={Math.round(ratio * 100)}
          >
            <span style={{ transform: `scaleX(${ratio})` }} />
          </div>
        </div>
      ) : board.status === 'results' ? (
        <section className="ps-tv-results">
          <header>
            {winner ? <Trophy aria-hidden="true" /> : <Flag aria-hidden="true" />}
            <p className="ps-tv-label">Итоги игры</p>
            <h1>{winner?.name ?? 'Игра завершена без победителя'}</h1>
          </header>
          <ul className="ps-tv-result-list" tabIndex={0} aria-label="Места и выигрыши">
            {[...(board.results ?? [])]
              .sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity))
              .map((row, index) => (
                <li key={index}>
                  <span className="ps-tv-rank">{row.place ? `${row.place}-е` : '—'}</span>
                  <strong>{row.name}</strong>
                  <span>{rub(row.payout)}</span>
                </li>
              ))}
          </ul>
        </section>
      ) : (
        <section className="ps-tv-waiting">
          <div className="ps-tv-label">{board.stage || board.title}</div>
          <h1>
            {board.status === 'between_stages'
              ? 'Пауза между этапами'
              : board.status === 'settlement'
                ? 'Игра завершена'
                : 'Ожидание начала игры'}
          </h1>
        </section>
      )}
    </main>
  )
}
