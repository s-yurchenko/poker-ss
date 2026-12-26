import { useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronDown, Medal, Monitor, RotateCcw, Save, Trophy } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import {
  autoPrizes,
  fullyDistributed,
  percentagePrizes,
  place,
  prizeRecipients,
  settlement,
  totalShares,
} from '../domain/game.ts'
import type { Award, AwardType, Game, Send } from '../shared/types.ts'
import { fmt, parseAmount, rub } from './utils.ts'
import { AwardPanel } from './Awards.tsx'
import { JournalButton } from './Play.tsx'
import './results.css'

type Props = {
  game: Game
  send: Send
  readOnly: boolean
  showing: boolean
  onBack: () => void
  onRepeat: () => void
}

type Unit = 'rubles' | 'percent'
type CashValues = Record<string, number>
type Draft = {
  base: number
  awards: Award[]
  prizes: CashValues
  manual: boolean
  shares?: CashValues
}

function valueOf(values: CashValues, id: string): number {
  return Object.hasOwn(values, id) ? values[id] : 0
}

function savedDraft(game: Game): Draft {
  return {
    base: game.revision,
    awards: game.awards,
    prizes: game.prizes,
    manual: game.manual,
    shares: game.percentages,
  }
}

function draftTotals(game: Game, draft: Draft) {
  return settlement({ ...game, awards: draft.awards, prizes: draft.prizes })
}

function percentages(prizes: CashValues, pool: number): CashValues {
  if (pool <= 0) return {}
  return Object.fromEntries(Object.entries(prizes).map(([id, amount]) => [id, (amount / pool) * 100]))
}

function defaultShares(game: Game, recipients: string[]): CashValues {
  if (!recipients.length) return {}
  const weights = settlement(game).winnerId
    ? game.rules.shares.slice(0, recipients.length)
    : recipients.map(() => 1)
  const total = weights.reduce((sum, value) => sum + value, 0)
  return Object.fromEntries(recipients.map((id, index) => [id, (weights[index] / total) * 100]))
}

const percentLabel = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 8, useGrouping: false })
const dateLabel = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short' })

function elapsedTime(milliseconds: number): string {
  const minutes = Math.floor(Math.max(0, milliseconds) / 60_000)
  return minutes < 60 ? `${minutes} мин` : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`
}

export function Results(props: Props) {
  return <EveningResults key={`${props.game.id}:${props.readOnly}`} {...props} />
}

function EveningResults({ game, send, readOnly, showing, onBack, onRepeat }: Props) {
  const [local, setLocal] = useState<Draft | null>(null)
  const [unit, setUnit] = useState<Unit>('rubles')
  const [raw, setRaw] = useState<{ id: string; value: string } | null>(null)
  const [inputError, setInputError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const reduced = useReducedMotion()
  const draft = local ?? savedDraft(game)
  const totals = draftTotals(game, draft)
  const changedExternally = local !== null && local.base !== game.revision
  const winner = game.players.find((player) => player.id === totals.winnerId)
  const shareMismatch = totals.available > 0 && draft.shares && !fullyDistributed(draft.shares)
  const canPublish =
    !readOnly &&
    !busy &&
    !changedExternally &&
    !inputError &&
    !shareMismatch &&
    totals.available >= 0 &&
    totals.balance === 0

  const orderedPlayers = [...game.players].sort(
    (a, b) => (place(game, a.id) ?? Infinity) - (place(game, b.id) ?? Infinity),
  )
  const recipients = prizeRecipients(game)
  const paidPlaces = recipients.map((id) => game.players.find((player) => player.id === id)!)
  const configuredShares = defaultShares(game, recipients)
  const shares = draft.shares ?? (draft.manual ? percentages(draft.prizes, totals.available) : configuredShares)

  async function run(task: () => Promise<boolean>) {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    try {
      return await task()
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function write(next: Draft, newAwardType?: AwardType): Promise<boolean> {
    const accepted = await send('settlement.edit', {
      awards: next.awards,
      newAwardType,
      prizes: next.prizes,
      manual: next.manual,
      percentages: next.shares,
    })
    if (accepted) {
      setLocal(null)
      setRaw(null)
      setInputError('')
    }
    return accepted
  }

  async function continueAfterDraft(type: 'game.complete' | 'tv.show') {
    await run(async () => {
      if (local && !(await write(draft))) return false
      return send(type, type === 'tv.show' ? { id: game.id } : {})
    })
  }

  function changeUnit(next: Unit) {
    if (inputError) return
    setRaw(null)
    setUnit(next)
  }

  function changePrize(id: string, text: string) {
    setRaw({ id, value: text })
    const value = parseAmount(text, unit)
    if (value === undefined) {
      setInputError(unit === 'rubles' ? 'Введите сумму в целых рублях.' : 'Введите неотрицательную долю.')
      return
    }
    try {
      const updatedShares = unit === 'percent' ? { ...shares, [id]: value } : undefined
      const newPrizes = updatedShares
        ? percentagePrizes(
            totals.available,
            recipients.map((recipient) => [recipient, valueOf(updatedShares, recipient)]),
          )
        : { ...draft.prizes, [id]: value }
      const edited = { ...draft, prizes: newPrizes, manual: true, shares: updatedShares }
      draftTotals(game, edited)
      setLocal(edited)
      setInputError('')
    } catch {
      setInputError('Сумма выплат превышает допустимый диапазон.')
    }
  }

  function resetPrizes() {
    const prizes = autoPrizes({ ...game, awards: draft.awards })
    setRaw(null)
    setInputError('')
    setLocal({ ...draft, base: game.revision, prizes, manual: false, shares: undefined })
  }

  async function commitAward(awards: Award[], newAwardType?: AwardType) {
    const revised = { ...game, awards }
    const available = settlement({ ...revised, prizes: {} }).available
    let next = { ...draft, awards }
    if (available !== totals.available) {
      const useEnteredShares = draft.manual && (draft.shares !== undefined || totals.available > 0)
      const prizes = useEnteredShares
        ? percentagePrizes(
            available,
            recipients.map((id) => [id, valueOf(shares, id)]),
          )
        : autoPrizes(revised)
      next = { ...next, prizes, manual: useEnteredShares, shares: useEnteredShares ? shares : undefined }
    }
    return run(() => write(next, newAwardType))
  }

  return (
    <motion.section
      className="payout-page"
      initial={{ opacity: reduced ? 1 : 0.7 }}
      animate={{ opacity: 1 }}
      aria-labelledby="payout-title"
    >
      <div className="payout-title">
        {readOnly && (
          <button className="payout-text-button" onClick={onBack}>
            <ArrowLeft size={17} /> К истории
          </button>
        )}
        <div className="payout-panel-heading">
          <div>
            <div className="payout-context">{readOnly ? 'Завершённый вечер' : game.title}</div>
            <h1 className="page-title" id="payout-title">
              {readOnly ? game.title : 'Итоги вечера'}
            </h1>
            {readOnly && game.startedAt !== null && game.endedAt !== null && (
              <p className="muted">
                {dateLabel.format(game.startedAt)} · {elapsedTime(game.endedAt - game.startedAt)}
              </p>
            )}
          </div>
          {readOnly && (
            <button className="primary" onClick={onRepeat}>
              <RotateCcw size={17} /> Повторить игру
            </button>
          )}
        </div>
      </div>

      <div className="payout-overview">
        <section className="panel payout-winner">
          <div className="payout-icon">
            <Trophy size={26} />
          </div>
          <div>
            <p>{winner ? 'Победитель вечера' : 'Итог вечера'}</p>
            <h2>{winner?.name ?? 'Без победителя'}</h2>
          </div>
        </section>
        <div className="panel payout-metric">
          <span>Общий банк</span>
          <strong>{rub(totals.bank)}</strong>
        </div>
        <div className="panel payout-metric">
          <span>Денежные награды</span>
          <strong>{rub(totals.bank - totals.available)}</strong>
        </div>
        <div className="panel payout-metric">
          <span>На призы</span>
          <strong>{rub(totals.available)}</strong>
        </div>
      </div>

      {changedExternally && (
        <div className="payout-alert" role="status">
          <span>Данные игры обновились. Введённые суммы сохранены для повторной сверки.</span>
          <button
            onClick={() =>
              setLocal({
                ...draft,
                base: game.revision,
                prizes: draft.shares
                  ? percentagePrizes(
                      totals.available,
                      recipients.map((id) => [id, valueOf(draft.shares!, id)]),
                    )
                  : draft.prizes,
              })
            }
          >
            Сверить с новым банком
          </button>
        </div>
      )}

      <div className="payout-workspace">
        <AwardPanel
          game={{ ...game, awards: draft.awards, manual: draft.manual }}
          busy={busy || changedExternally || !!inputError}
          onSave={readOnly ? undefined : commitAward}
        />

        <section className="panel payout-section">
          <div className="payout-panel-heading">
            <h2>Призы</h2>
            {!readOnly && totals.available > 0 && (
              <div className="payout-units" role="group" aria-label="Единицы расчёта">
                <button
                  aria-pressed={unit === 'rubles'}
                  onClick={() => changeUnit('rubles')}
                  disabled={busy || !!inputError}
                >
                  ₽
                </button>
                <button
                  aria-pressed={unit === 'percent'}
                  onClick={() => changeUnit('percent')}
                  disabled={busy || !!inputError}
                >
                  %
                </button>
              </div>
            )}
          </div>
          <ul className="payout-list">
            {paidPlaces.map((player) => {
              const rank = place(game, player.id)
              const editUnit = totals.available > 0 ? unit : 'rubles'
              const value =
                editUnit === 'rubles'
                  ? String(valueOf(draft.prizes, player.id))
                  : percentLabel.format(valueOf(shares, player.id))
              return (
                <li key={player.id}>
                  <div>
                    <strong>{player.name}</strong>
                    {rank !== null && <small>{rank}-е место</small>}
                  </div>
                  {readOnly ? (
                    <span>{rub(valueOf(draft.prizes, player.id))}</span>
                  ) : (
                    <>
                      <span className="payout-converted">
                        {editUnit === 'percent'
                          ? rub(valueOf(draft.prizes, player.id))
                          : totals.available > 0
                            ? `${percentLabel.format(valueOf(shares, player.id))}%`
                            : ''}
                      </span>
                      <label className="payout-input">
                        <input
                          aria-label={`Приз, ${player.name}, ${editUnit === 'rubles' ? 'рубли' : 'проценты'}`}
                          inputMode={editUnit === 'rubles' ? 'numeric' : 'decimal'}
                          disabled={busy}
                          value={raw?.id === player.id ? raw.value : value}
                          onBlur={() => {
                            if (!inputError) setRaw(null)
                          }}
                          onChange={(event) => changePrize(player.id, event.target.value)}
                        />
                        <span aria-hidden="true">{editUnit === 'rubles' ? '₽' : '%'}</span>
                      </label>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          {!!inputError && (
            <p className="payout-error" role="alert">
              {inputError}
            </p>
          )}
          {!readOnly && (
            <div className="payout-adjustments">
              <button className="payout-text-button" disabled={busy || changedExternally} onClick={resetPrizes}>
                <RotateCcw size={15} /> Пересчитать автоматически
              </button>
              {local && (
                <button
                  disabled={busy || changedExternally || !!inputError}
                  onClick={() => void run(() => write(draft))}
                >
                  <Save size={16} /> Сохранить черновик
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      <section className="panel payout-section payout-receipts">
        <div className="payout-panel-heading">
          <h2>Сверка по игрокам</h2>
          <span className="muted">{game.players.length} чел.</span>
        </div>
        <div className="payout-table-scroll" tabIndex={0} role="region" aria-label="Взносы и выплаты по игрокам">
          <table>
            <thead>
              <tr>
                <th scope="col">Игрок</th>
                <th scope="col">Взносы</th>
                <th scope="col">Приз</th>
                <th scope="col">Награды</th>
                <th scope="col">К выдаче</th>
                <th scope="col">Чистый результат</th>
              </tr>
            </thead>
            <tbody>
              {orderedPlayers.map((player) => {
                const row = totals.rows.find((item) => item.playerId === player.id)!
                return (
                  <tr key={player.id}>
                    <th scope="row">{row.name}</th>
                    {[row.fees, row.prize, row.award, row.payout].map((value, index) => (
                      <td key={index}>{rub(value)}</td>
                    ))}
                    <td className={row.net > 0 ? 'payout-positive' : 'muted'}>
                      {row.net > 0 ? '+' : ''}
                      {rub(row.net)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Итого</th>
                <td>{rub(totals.bank)}</td>
                <td>{rub(totals.rows.reduce((sum, row) => sum + row.prize, 0))}</td>
                <td>{rub(totals.bank - totals.available)}</td>
                <td>{rub(totals.bank - totals.balance)}</td>
                <td>{rub(totals.balance === 0 ? 0 : -totals.balance)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <details className="panel payout-details">
        <summary>
          <Medal size={18} /> Места по этапам <ChevronDown size={18} />
        </summary>
        <div className="payout-stages">
          {game.rounds.map((round, index) => (
            <section key={round.stageId}>
              <h3>{game.rules.stages[index].title}</h3>
              <ul className="payout-list">
                {[...game.players]
                  .sort((a, b) => (place(game, a.id, index) ?? Infinity) - (place(game, b.id, index) ?? Infinity))
                  .map((player) => {
                    const rank = place(game, player.id, index)
                    return (
                      <li key={player.id}>
                        <span>{player.name}</span>
                        <span>{rank === null ? '—' : fmt(rank)}</span>
                      </li>
                    )
                  })}
              </ul>
            </section>
          ))}
        </div>
      </details>

      <footer className="panel payout-footer">
        <div
          className={
            totals.balance === 0 && totals.available >= 0 && !shareMismatch ? 'payout-balanced' : 'payout-error'
          }
          role="status"
        >
          {totals.available < 0 ? (
            <>Награды превышают банк на {rub(-totals.available)}</>
          ) : totals.balance > 0 ? (
            <>Осталось распределить {rub(totals.balance)}</>
          ) : totals.balance < 0 ? (
            <>Выплаты превышают банк на {rub(-totals.balance)}</>
          ) : shareMismatch && draft.shares ? (
            <>Сумма долей {percentLabel.format(totalShares(draft.shares))}%. Требуется 100%.</>
          ) : (
            <>
              <Check size={18} /> {readOnly ? 'Банк распределён' : 'Весь банк распределён'}
            </>
          )}
        </div>
        <div className="payout-actions">
          {!readOnly && <JournalButton game={game} send={send} />}
          {showing ? (
            <button disabled={busy} onClick={() => void run(() => send('tv.hide'))}>
              <Monitor size={18} /> Скрыть с ТВ
            </button>
          ) : (
            <button disabled={readOnly ? busy : !canPublish} onClick={() => void continueAfterDraft('tv.show')}>
              <Monitor size={18} /> Показать итоги на ТВ
            </button>
          )}
          {!readOnly && (
            <button
              className="primary"
              disabled={!canPublish}
              onClick={() => void continueAfterDraft('game.complete')}
            >
              <Check size={18} /> Сохранить итоги
            </button>
          )}
        </div>
      </footer>
    </motion.section>
  )
}
