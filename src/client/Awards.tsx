import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ChevronRight, Medal, Minus, Pencil, Plus, Trash2, X } from 'lucide-react'
import { bank } from '../domain/game.ts'
import type { Award, AwardType, Game } from '../shared/types.ts'
import { parseAmount, rub, uid } from './utils.ts'
import './results.css'

type AwardEditor = { type?: AwardType; award?: Award; removing?: boolean }
type SaveAwards = (awards: Award[], newType?: AwardType) => Promise<boolean>
type Props = { game: Game; busy: boolean; onSave?: SaveAwards }

function totalAwards(awards: Award[]) {
  return awards.reduce((sum, item) => sum + item.amount, 0)
}

export function AwardPanel({ game, busy, onSave }: Props) {
  const [dialog, setDialog] = useState<AwardEditor | null>(null)
  const readOnly = !onSave
  const types = game.rules.awardTypes ?? []
  const listed = readOnly ? game.awards : game.awards.filter((award) => !award.typeId)
  const between = game.phase === 'between_stages'
  const shortfall = between ? totalAwards(game.awards) - bank(game) : 0
  const names = new Map(game.players.map((player) => [player.id, player.name]))

  return (
    <section className="panel payout-section">
      <div className="payout-panel-heading">
        <h2>
          <Medal size={19} /> Денежные награды
        </h2>
        {between ? (
          <strong>{rub(totalAwards(game.awards))}</strong>
        ) : !readOnly && (
          <button disabled={busy} onClick={() => setDialog({})}>
            <Plus size={16} /> Добавить
          </button>
        )}
      </div>
      {!readOnly &&
        types.map((type) => {
          const awards = game.awards.filter((award) => award.typeId === type.id)
          const summary = awards.map((item) => `${names.get(item.playerId)} × ${item.count}`).join(' · ')
          return (
            <button
              key={type.id}
              className="award-type"
              aria-label={`Начислить «${type.name}», ${rub(type.amount)} за штуку`}
              disabled={busy}
              onClick={() => setDialog({ type })}
            >
              <span>
                <strong>{type.name}</strong> · {rub(type.amount)} за шт.
                <small>{summary || 'Указать количество по игрокам'}</small>
              </span>
              <strong>{rub(totalAwards(awards))}</strong>
              <ChevronRight size={18} />
            </button>
          )
        })}
      {shortfall > 0 && <p className="muted">До выплаты наград в банке не хватает {rub(shortfall)}.</p>}
      {listed.length ? (
        <ul className="payout-list">
          {listed.map((award) => (
            <li key={award.id}>
              <div>
                <strong>{award.name}</strong>
                {award.count && <span className="muted"> · {award.count} × {rub(award.amount / award.count)}</span>}
                <small>{names.get(award.playerId)}</small>
              </div>
              <span>{rub(award.amount)}</span>
              {!readOnly && (
                <div className="payout-award-controls">
                  <button
                    className="icon"
                    aria-label={`Изменить награду «${award.name}»`}
                    disabled={busy}
                    onClick={() => setDialog({ award })}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon danger"
                    aria-label={`Удалить награду «${award.name}»`}
                    disabled={busy}
                    onClick={() => setDialog({ award, removing: true })}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : readOnly || !types.length ? (
        <p className="muted">{readOnly ? 'Наград нет' : 'Добавьте разовую награду или задайте цену за штуку.'}</p>
      ) : null}
      {dialog && onSave && (
        <AwardDialog
          dialog={dialog}
          game={game}
          busy={busy}
          onSave={onSave}
          onClose={() => {
            if (!busy) setDialog(null)
          }}
        />
      )}
    </section>
  )
}

function ReconciliationDialog({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current
    element?.showModal()
    return () => {
      if (element?.open) element.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className="payout-dialog"
      aria-labelledby="payout-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="payout-panel-heading">
        <h2 id="payout-dialog-title">{title}</h2>
        <button className="icon" aria-label="Закрыть" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  )
}

function AwardDialog({
  dialog,
  game,
  busy,
  onSave,
  onClose,
}: Props & { dialog: AwardEditor; onSave: SaveAwards; onClose: () => void }) {
  const { type, award, removing } = dialog
  const [id] = useState(() => type?.id ?? award?.id ?? uid())
  const [byCount, setByCount] = useState(!!type)
  const [name, setName] = useState(type?.name ?? award?.name ?? '')
  const [text, setText] = useState(String(type?.amount ?? award?.amount ?? ''))
  const [playerId, setPlayerId] = useState(award?.playerId ?? game.players[0].id)
  const [counts, setCounts] = useState(() =>
    game.players.map((player) => {
      const previous = game.awards.find((item) => item.typeId === id && item.playerId === player.id)
      return { player, id: previous?.id ?? uid(), count: previous?.count ?? 0 }
    }),
  )
  const [error, setError] = useState('')
  const parsed = parseAmount(text, 'rubles')
  const price = parsed ?? 0
  const title = type?.name ?? name.trim()
  const duplicate =
    byCount && !type && game.rules.awardTypes?.some((item) => item.name.trim().toLowerCase() === title.toLowerCase())
  const valid = removing || (!!title && text.trim() !== '' && parsed !== undefined && (!byCount || price > 0))
  const newType = byCount && !type ? { id, name: title, amount: price } : undefined

  function revisedAwards(): Award[] {
    if (removing) return game.awards.filter((item) => item.id !== id)
    if (!byCount) {
      const updated = { id, name: title, playerId, amount: price }
      if (!award) return [...game.awards, updated]
      return game.awards.map((item) => (item.id === id ? updated : item))
    }
    const next = game.awards.filter((item) => item.typeId !== id)
    for (const { player, count, id: awardId } of counts) {
      if (!count) continue
      next.push({ id: awardId, typeId: id, name: title, playerId: player.id, count, amount: count * price })
    }
    return next
  }

  const awards = revisedAwards()
  const previous = totalAwards(game.awards)
  const total = totalAwards(awards)
  const available = bank(game) - total
  const between = game.phase === 'between_stages'
  const recalculating = total !== previous && game.manual
  // A later buy can cover awards earned on a free stage. At settlement allow
  // reducing a shortfall one award type at a time, but never increasing it.
  const canSave =
    valid && !duplicate && Number.isSafeInteger(total) && (between || available >= 0 || total < previous)
  const action = removing ? 'Удалить награду' : byCount ? 'Сохранить начисления' : 'Сохранить награду'

  function adjust(index: number, delta: number) {
    setCounts((current) =>
      current.map((item, i) => (i === index ? { ...item, count: Math.max(0, item.count + delta) } : item)),
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !canSave) return
    setError('')
    try {
      if (await onSave(awards, newType)) onClose()
      else setError('Награды не сохранены. Проверьте связь и повторите попытку.')
    } catch {
      setError('Не удалось пересчитать призы. Проверьте доли и суммы.')
    }
  }

  return (
    <ReconciliationDialog
      title={type?.name ?? (removing ? 'Удалить награду?' : award ? 'Изменить награду' : 'Добавить награду')}
      onClose={onClose}
    >
      <form className="payout-award-form" onSubmit={submit}>
        {!type && !award && (
          <div className="payout-units award-modes" role="group" aria-label="Вид начисления">
            <button type="button" aria-pressed={!byCount} onClick={() => setByCount(false)}>
              Разовая
            </button>
            <button type="button" aria-pressed={byCount} onClick={() => setByCount(true)}>
              По количеству
            </button>
          </div>
        )}
        {type ? (
          <p>{rub(type.amount)} за штуку · За весь вечер</p>
        ) : removing && award ? (
          <p>{award.name} · {rub(award.amount)}</p>
        ) : (
          <>
            <label>
              Название
              <input
                autoFocus
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Баунти"
              />
            </label>
            {duplicate && (
              <p className="payout-error">Награда с таким названием уже есть. Откройте её в списке.</p>
            )}
            {!byCount && (
              <label>
                Игрок
                <select value={playerId} onChange={(event) => setPlayerId(event.target.value)}>
                  {game.players.map((player) => (
                    <option value={player.id} key={player.id}>
                      {player.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {byCount ? 'Цена за штуку, ₽' : 'Сумма, ₽'}
              <input required inputMode="numeric" value={text} onChange={(event) => setText(event.target.value)} />
            </label>
            {text && (parsed === undefined || (byCount && price === 0)) && (
              <p className="payout-error">
                {byCount ? 'Введите цену от 1 ₽ в целых рублях.' : 'Введите сумму в целых рублях.'}
              </p>
            )}
          </>
        )}
        {byCount && (
          <ul className="award-players">
            {counts.map(({ player, count }, index) => (
              <li key={player.id}>
                <div>
                  <strong>{player.name}</strong>
                  <small>{Number.isSafeInteger(count * price) ? rub(count * price) : '—'}</small>
                </div>
                <button
                  type="button"
                  className="icon"
                  aria-label={`Уменьшить количество · ${player.name}`}
                  disabled={busy || count === 0}
                  onClick={() => adjust(index, -1)}
                >
                  <Minus size={17} />
                </button>
                <output aria-label={`Количество · ${player.name}`}>{count}</output>
                <button
                  type="button"
                  className="icon award-plus"
                  aria-label={`Увеличить количество · ${player.name}`}
                  disabled={busy}
                  onClick={() => adjust(index, 1)}
                >
                  <Plus size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {byCount ? (
          <div className="award-summary" aria-live="polite">
            <span>Все награды</span>
            <strong>{Number.isSafeInteger(total) ? rub(total) : 'Слишком много'}</strong>
            <span>{available < 0 ? 'Не хватает в банке' : 'Остаток на призы'}</span>
            <strong className={available < 0 ? 'payout-error' : 'payout-positive'}>
              {Number.isSafeInteger(total) ? rub(Math.abs(available)) : '—'}
            </strong>
          </div>
        ) : valid && (
          <p className={available < 0 ? 'payout-error' : 'muted'}>
            {available < 0
              ? `Награды превышают банк на ${rub(-available)}.`
              : `На призы останется ${rub(available)}.`}
          </p>
        )}
        {error && <p className="payout-error" role="alert">{error}</p>}
        {game.manual && (byCount || recalculating) && (
          <p>При изменении суммы наград призы пересчитаются в тех же долях.</p>
        )}
        <div className="payout-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button className="primary" disabled={!canSave || busy}>
            {recalculating ? 'Подтвердить перерасчёт' : action}
          </button>
        </div>
      </form>
    </ReconciliationDialog>
  )
}
