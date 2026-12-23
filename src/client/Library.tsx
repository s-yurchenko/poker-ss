import { useState } from 'react'
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock3,
  Coins,
  Copy,
  History,
  Layers,
  Pencil,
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
type LibraryProps = {
  page: 'home' | 'templates' | 'choose'
  templates: Template[]
  history: Game[]
  game: Game | null
  restored?: boolean
  proceed: () => void
  browse: () => void
  archive: () => void
  open: (game: Game) => void
  begin: (rules: Rules) => void
  edit: (rules: Rules, id?: string) => void
  remove: (item: Template) => void
}
function count(n: number) {
  return (
    n +
    ' ' +
    (n % 100 >= 11 && n % 100 <= 14
      ? 'этапов'
      : n % 10 === 1
        ? 'этап'
        : n % 10 >= 2 && n % 10 <= 4
          ? 'этапа'
          : 'этапов')
  )
}

export function Library({
  page,
  templates,
  history,
  game,
  restored,
  proceed,
  browse,
  archive,
  open,
  begin,
  edit,
  remove,
}: LibraryProps) {
  const home = page === 'home',
    manage = page === 'templates'
  const own = templates.map((t) => ({ ...t, custom: true }))
  const stock = presets.map((rules, i) => ({ rules, id: 'preset-' + i, custom: false }))
  const items = home ? [...own, ...stock].slice(0, 3) : [...own, ...stock]
  return (
    <div className="library">
      {home ? (
        <section className="hero panel">
          <div className="hero-content">
            <div className="hero-meta">
              {game ? (
                <>
                  <span className="live-dot" />
                  {game.phase === 'playing' && !game.clock?.running ? 'На паузе' : phaseText[game.phase]}
                </>
              ) : (
                <>
                  <CalendarDays size={17} />
                  {new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}
                </>
              )}
            </div>
            <h1>{game?.title ?? 'Покерный вечер'}</h1>
            <p>
              {game ? (
                <>
                  {restored ? 'Игра восстановлена · ' : ''}Игроков {game.players.length} · Банк {rub(bank(game))}
                </>
              ) : (
                'Выберите готовую конфигурацию или задайте свои правила.'
              )}
            </p>
            <div className="row hero-actions">
              <button className="primary" onClick={proceed}>
                {game ? (
                  <>
                    <ArrowRight size={19} />
                    Продолжить
                  </>
                ) : (
                  <>
                    <Plus size={20} />
                    Новая игра
                  </>
                )}
              </button>
              <button onClick={game ? archive : () => edit(newRules())}>
                {game ? (
                  <>
                    <History size={17} />
                    История
                  </>
                ) : (
                  <>
                    <Layers size={17} />
                    Создать шаблон
                  </>
                )}
              </button>
            </div>
          </div>
          <div className="hero-art">
            <BankArt />
          </div>
        </section>
      ) : (
        <div className="page-title row between">
          <h1>{manage ? 'Конфигурации' : 'Новая игра'}</h1>
          <button className="primary" onClick={() => edit(newRules())}>
            <Plus size={18} />
            {manage ? 'Создать шаблон' : 'С нуля'}
          </button>
        </div>
      )}
      {(!home || !game) && (
        <section className="library-section">
          <div className="row between section-title">
            <h2>{home ? 'Быстрый старт' : manage ? 'Шаблоны' : 'Выберите шаблон'}</h2>
            {home && (
              <button className="plain" onClick={browse}>
                Все конфигурации <ChevronRight size={16} />
              </button>
            )}
          </div>
          <div className="template-grid">
            {items.map(({ rules: r, id, custom }) => {
              const s = r.stages[0],
                Icon = custom ? Layers : r.stages.length > 1 ? Trophy : s.rebuys ? Zap : Coins
              const title =
                manage && !custom
                  ? 'Скопировать в мои шаблоны'
                  : manage
                    ? 'Изменить шаблон'
                    : home
                      ? 'Быстрый старт'
                      : 'Настроить игру'
              const choose = () => (home ? begin(r) : edit(r, manage && custom ? id : undefined))
              return (
                <article className="panel template" key={id}>
                  <div className="row between">
                    <span className="template-icon">
                      <Icon size={21} />
                    </span>
                    <span className="template-label">
                      {manage ? (custom ? 'Мой шаблон' : 'Встроенный') : count(r.stages.length)}
                    </span>
                  </div>
                  <h3>{r.name}</h3>
                  <div className="row terms">
                    <span>
                      <Clock3 size={15} />
                      {s.levels[0].min} мин
                    </span>
                    <span>
                      <Coins size={15} />
                      Бай {rub(s.price)}
                    </span>
                  </div>
                  <div className="row between template-footer">
                    <span className="muted">
                      {manage ? count(r.stages.length) + ' · ' : ''}
                      {s.rebuys ? 'Ребай ' + rub(s.rebuy) : 'Без ребаев'}
                    </span>
                    <div className="row tools">
                      {manage && custom && (
                        <button
                          className="icon danger"
                          onClick={() => remove({ rules: r, id })}
                          title="Удалить шаблон"
                          aria-label={'Удалить шаблон ' + r.name}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                      <button
                        className="icon choose"
                        onClick={choose}
                        title={title}
                        aria-label={title + ' · ' + r.name}
                      >
                        {manage ? custom ? <Pencil size={16} /> : <Copy size={16} /> : <ArrowRight size={19} />}
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}
      {home && (
        <section className="library-section">
          <div className="row between section-title">
            <h2>Последние игры</h2>
            {!!history.length && (
              <button className="plain" onClick={archive}>
                Вся история <ChevronRight size={16} />
              </button>
            )}
          </div>
          <HistoryList games={history.slice(0, 3)} open={open} />
        </section>
      )}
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
