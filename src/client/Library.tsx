import { useState } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  Clock3,
  Coins,
  Copy,
  Ellipsis,
  History,
  Layers,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
  Trophy,
  Users,
  Zap,
} from 'lucide-react'
import type { Game, Rules, Stage, Template } from '../shared/types.ts'
import { bank, settlement } from '../domain/game.ts'
import { uid, date, rub, fmt } from './utils.ts'
import { clockText, useClock } from './TV.tsx'
import { BankArt } from './BankArt.tsx'

function stage(title: string, min: number, rebuys = false, second = false): Stage {
  const levels = [25, 50, 100, 150, 200, 300].map((value) => {
    const sb = value * (second ? 4 : 1)
    return { id: uid(), min, sb, bb: sb * 2, rest: false }
  })
  if (rebuys && min === 10) {
    levels.splice(3, 0, { id: uid(), min: 5, sb: 0, bb: 0, rest: true })
    levels.at(-1)!.min = 15
  }
  return {
    id: uid(),
    title,
    stack: second ? 20000 : 10000,
    price: 500,
    rebuys,
    rebuy: 300,
    chips: 5000,
    until: 5,
    levels,
  }
}
const rules = (name: string, shares: number[], ...stages: Stage[]): Rules => ({
  schemaVersion: 1,
  name,
  stages,
  shares,
})
export const newRules = () => rules('', [60, 40], stage('Основной этап', 10))
const presets = [
  rules('Пятничный покер', [60, 40], stage('Фестиваль', 10, true), stage('Турнир', 15, false, true)),
  rules('Классика', [50, 30, 20], stage('Турнир', 15)),
  rules('Турбо', [100], stage('Турбо', 5, true)),
]

const phaseText = {
  draft: 'Подготовка',
  playing: 'Игра идёт',
  between_stages: 'Между этапами',
  settlement: 'Расчёт выплат',
  completed: 'Итоги',
}

const plural = new Intl.PluralRules('ru')
function count(n: number, noun = 'этап') {
  const form = plural.select(n)
  return n + ' ' + noun + (form === 'one' ? '' : form === 'few' ? 'а' : 'ов')
}

type LibraryProps = {
  choosing: boolean
  templates: Template[]
  game: Game | null
  connected: boolean
  restored?: boolean
  proceed: () => void
  choose: (open: boolean) => void
  begin: (rules: Rules, id?: string) => Promise<boolean>
  edit: (rules: Rules, id?: string) => void
  remove: (item: Template) => void
}

function ActiveGame({ game, connected, restored, proceed }: Pick<LibraryProps, 'connected' | 'restored' | 'proceed'> & { game: Game }) {
  const { clock, rules, rounds, phase } = game
  const left = useClock(clock, connected)
  const stage = phase === 'settlement' ? undefined : rules.stages[phase === 'playing' ? rounds.length - 1 : rounds.length]
  const level = clock && stage?.levels[clock.index]
  const number = clock && stage?.levels.slice(0, clock.index + 1).filter((l) => !l.rest).length
  return (
    <section className="hero panel" aria-label="Активная игра">
      <div className="hero-content">
        <div className="hero-meta">
          <span className="live-dot" />
          {restored && 'Игра восстановлена · '}
          {phase === 'playing' && !clock?.running ? 'На паузе' : phaseText[phase]}
          {level && <strong className="game-time">{clockText(left)}</strong>}
        </div>
        <h1>{game.title}</h1>
        <p>
          {stage && stage.title + ' · '}
          {level && (level.rest ? 'Перерыв · ' : 'Уровень ' + number + ' · ')}
          Игроков {game.players.length} · Банк {rub(bank(game))}
        </p>
        <div className="row hero-actions">
          <button className="primary" onClick={proceed}>Продолжить <ArrowRight size={18} /></button>
        </div>
      </div>
      <div className="hero-art"><BankArt /></div>
    </section>
  )
}

export function Library({ choosing, templates, game, connected, restored, proceed, choose, begin, edit, remove }: LibraryProps) {
  const [starting, setStarting] = useState(false)
  const ready = choosing || !templates.length
  const items: { id?: string; rules: Rules }[] = ready ? presets.map((rules) => ({ rules })) : templates
  const empty = !game && !templates.length
  const featured = !game && items.length === 1
  const create = () => ready ? edit(newRules()) : choose(true)
  const launch = async (rules: Rules, id?: string) => {
    if (starting || game) return
    setStarting(true)
    try {
      await begin(rules, id)
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="library">
      {game && !choosing && (
        <ActiveGame game={game} connected={connected} restored={restored} proceed={proceed} />
      )}
      {empty && (
        <section className="hero panel">
          <div className="hero-content">
            <div className="hero-meta">
              <CalendarDays size={17} />
              {new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}
            </div>
            <h1>Мои игры</h1>
            <p>Создайте игру или выберите готовую. Правила сохранятся автоматически.</p>
            <div className="row hero-actions">
              <button className="primary" onClick={create}><Plus size={20} /> Создать игру</button>
            </div>
          </div>
          <div className="hero-art"><BankArt /></div>
        </section>
      )}
      {choosing && <button className="plain" onClick={() => choose(false)}><ArrowLeft size={17} /> Мои игры</button>}
      <section className="library-section">
        <div className="row between section-title">
          {empty || (game && !choosing) ? <h2>{ready ? 'Готовые игры' : 'Мои игры'}</h2> :
            <h1>{choosing ? 'Создать игру' : 'Мои игры'}</h1>}
          {!empty && (
            <button className="primary" onClick={create}>
              <Plus size={18} /> {ready ? 'С нуля' : 'Создать игру'}
            </button>
          )}
        </div>
        {choosing && <p className="muted">Выберите готовые правила или создайте игру с нуля.</p>}
        <div className="game-grid">
          {items.map(({ rules: r, id }) => {
            const s = r.stages[0]
            const Icon = r.stages.length > 1 ? Trophy : s.rebuys ? Zap : id ? Layers : Coins
            const active = !!id && game?.sourceId === id
            const intervals = r.stages.reduce((n, stage) => n + stage.levels.length, 0)
            return (
              <article className={featured ? 'panel game-card hero featured' : 'panel game-card'} key={id ?? r.name}>
                {featured && <div className="hero-art"><BankArt /></div>}
                <div className="row between">
                  <span className="game-icon"><Icon size={21} /></span>
                  {id && (
                    <details className="game-menu"
                      onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.currentTarget.open = false
                          e.currentTarget.querySelector('summary')?.focus()
                        }
                      }}
                    >
                      <summary aria-label={'Действия · ' + r.name}><Ellipsis size={20} /></summary>
                      <div className="panel">
                        <button onClick={() => edit({ ...r, name: r.name + ' (копия)' })}>
                          <Copy size={16} /> Дублировать
                        </button>
                        {!active && (
                          <button className="danger" onClick={(e) => {
                            e.currentTarget.closest('details')!.open = false
                            remove({ id, rules: r })
                          }}><Trash2 size={16} /> Удалить</button>
                        )}
                      </div>
                    </details>
                  )}
                </div>
                <h3>{r.name}</h3>
                <div className="row terms">
                  <span><Layers size={15} /> {count(r.stages.length)}</span>
                  <span><Clock3 size={15} /> {count(intervals, 'интервал')}</span>
                </div>
                <div className="row terms">
                  <span><Coins size={15} /> Бай {rub(s.price)}</span>
                  <span><Trophy size={15} /> {r.shares.join(' / ')} %</span>
                </div>
                <div className="row between game-actions">
                  {active ? (
                    <span className="row"><span className="live-dot" /> {phaseText[game.phase]}</span>
                  ) : (
                    <>
                      <button aria-label={'Настроить · ' + r.name} onClick={() => edit(r, id)}>
                        <Pencil size={15} /> Настроить
                      </button>
                      {!choosing && <button className="primary" aria-label={'Запустить · ' + r.name}
                        disabled={!!game || starting} onClick={() => launch(r, id)}
                        title={game ? 'Сначала завершите активную игру или отмените подготовку' : undefined}>
                        <Play size={15} fill="currentColor" /> Запустить
                      </button>}
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function HistoryList({
  games,
  open,
  filtered = false,
}: {
  games: Game[]
  open: (game: Game) => void
  filtered?: boolean
}) {
  if (!games.length)
    return (
      <div className="no-records panel row">
        <History size={19} />
        {filtered ? 'По заданным условиям игр нет' : 'Здесь появятся итоги завершённых игр'}
      </div>
    )
  return (
    <div className="history-list panel">
      {games.map((game) => {
        const { winnerId, bank } = settlement(game)
        const winner = game.players.find((p) => p.id === winnerId)
        const min = Math.floor((game.endedAt! - game.startedAt!) / 60000)
        return (
          <button key={game.id} onClick={() => open(game)}>
            <span>
              <strong>{game.title}</strong>
              <small>{date(game.startedAt!)}</small>
            </span>
            <span>
              <Users size={16} />
              {fmt(game.players.length)} · {count(game.rounds.length)}
              <small>
                {min === 0
                  ? 'Меньше минуты'
                  : min < 60
                    ? min + ' мин'
                    : Math.floor(min / 60) + ' ч ' + (min % 60) + ' мин'}
              </small>
            </span>
            <span>
              <Trophy size={16} />
              {winner?.name ?? 'Без победителя'}
            </span>
            <strong>{rub(bank)}</strong>
            <ChevronRight size={18} />
          </button>
        )
      })}
    </div>
  )
}
const day = (stamp: number) =>
  new Date(stamp - new Date(stamp).getTimezoneOffset() * 60000).toISOString().slice(0, 10)
export function Archive({ games, open }: { games: Game[]; open: (game: Game) => void }) {
  const [query, setQuery] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState('')
  const filtered = games.filter((g) => {
    const when = day(g.startedAt!)
    return (
      g.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) &&
      (!from || when >= from) &&
      (!to || when <= to)
    )
  })
  return (
    <section>
      <h1 className="page-title">История</h1>
      <div className="filters row">
        <label className="search">
          <Search size={18} />
          <input
            aria-label="Поиск по названию"
            type="search"
            placeholder="Поиск по названию"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          С<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          По
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        {(query || from || to) && (
          <button
            onClick={() => {
              setFrom('')
              setTo('')
              setQuery('')
            }}
          >
            Сбросить
          </button>
        )}
      </div>
      <HistoryList games={filtered} open={open} filtered={!!games.length} />
    </section>
  )
}
