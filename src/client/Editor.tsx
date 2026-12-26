import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Coffee,
  LockKeyhole,
  Plus,
  Trash2,
} from 'lucide-react'
import { validateRules } from '../domain/validation.ts'
import type { AwardType, Game, Level, Rules, Stage } from '../shared/types.ts'
import { uid } from './utils.ts'
import './editor.css'

type Props = {
  initial: Rules
  live?: Game
  onSave: (rules: Rules, action: 'save' | 'start' | 'future') => Promise<boolean>
  onCancel: () => void
  mode: 'new' | 'saved' | 'current'
  canStart: boolean
}

function moveItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const next = [...items]
  const [item] = next.splice(index, 1)
  next.splice(index + direction, 0, item)
  return next
}

function makeLevel(previous?: Level): Level {
  return { id: uid(), min: previous?.min ?? 10, sb: previous?.sb ?? 25, bb: previous?.bb ?? 50, rest: false }
}

function NumberField({
  label,
  value,
  onChange,
  min = 0,
  minutes = false,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  minutes?: boolean
}) {
  return (
    <label className="editor-field">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        step={minutes ? 'any' : 1}
        inputMode={minutes ? 'decimal' : 'numeric'}
        value={Number.isFinite(value) ? value : ''}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
    </label>
  )
}

export function Editor({ initial, live, onSave, onCancel, mode, canStart }: Props) {
  const [rules, setRules] = useState(initial)
  const [saveForFuture, setSaveForFuture] = useState(false)
  const [shares, setShares] = useState(() => initial.shares.join(' / '))
  const [selected, setSelected] = useState(() => initial.stages[Math.max(0, (live?.rounds.length ?? 1) - 1)].id)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const index = Math.max(
    0,
    rules.stages.findIndex((stage) => stage.id === selected),
  )
  const stage = rules.stages[index]
  const started = live?.rounds.length ?? 0
  const startedStage = index < started
  const completedStage = startedStage && (index !== started - 1 || !live?.clock)
  const lockedCount = completedStage
    ? stage.levels.length
    : startedStage && live?.clock
      ? Math.max(live.clock.index, live.clock.previous?.index ?? 0) + 1
      : 0
  const playable = stage.levels.filter((level) => !level.rest)
  const types = rules.awardTypes ?? []
  const assigned = new Set(live?.awards.map((award) => award.typeId))

  function updateAwardType(id: string, patch: Partial<AwardType>) {
    setRules({ ...rules, awardTypes: types.map((type) => (type.id === id ? { ...type, ...patch } : type)) })
  }

  function updateStage(patch: Partial<Stage>) {
    setRules((previous) => ({
      ...previous,
      stages: previous.stages.map((item) => (item.id === stage.id ? { ...item, ...patch } : item)),
    }))
  }

  function updateLevel(levelId: string, patch: Partial<Level>) {
    updateStage({ levels: stage.levels.map((item) => (item.id === levelId ? { ...item, ...patch } : item)) })
  }

  function addStage() {
    const id = uid()
    setRules({
      ...rules,
      stages: [
        ...rules.stages,
        {
          id,
          title: `Этап ${rules.stages.length + 1}`,
          stack: 10000,
          price: 500,
          rebuys: false,
          rebuy: 300,
          chips: 5000,
          until: 1,
          levels: [makeLevel()],
        },
      ],
    })
    setSelected(id)
  }

  function removeStage() {
    const stages = rules.stages.filter((item) => item.id !== stage.id)
    setRules({ ...rules, stages })
    setSelected(stages[Math.max(0, index - 1)].id)
  }

  function addBreak() {
    const rest: Level = { id: uid(), min: 5, sb: 0, bb: 0, rest: true }
    const lastIndex = stage.levels.length - 1
    const canInsert = lastIndex >= Math.max(1, lockedCount) && !stage.levels[lastIndex - 1].rest
    const levels = [...stage.levels]
    if (canInsert) levels.splice(lastIndex, 0, rest)
    else levels.push(rest, makeLevel(playable.at(-1)))
    updateStage({ levels })
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError('')
    const draft: Rules = {
      ...rules,
      shares: shares.split('/').map((value) => (value.trim() ? Number(value.trim().replace(',', '.')) : NaN)),
    }
    if (types.length) {
      draft.awardTypes = types.map((type) => (assigned.has(type.id) ? type : { ...type, name: type.name.trim() }))
    } else delete draft.awardTypes
    try {
      validateRules(draft)
      setSaving(true)
      const start = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'start'
      if (!(await onSave(draft, start ? 'start' : saveForFuture ? 'future' : 'save')))
        setError('Изменения не сохранены. Проверьте состояние игры и повторите попытку.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Изменения не сохранены.')
    } finally {
      setSaving(false)
    }
  }

  let levelNumber = 0
  return (
    <form className="rules-editor" onSubmit={submit} noValidate aria-busy={saving}>
      <div className="page-title row between editor-heading">
        <h1>{mode === 'new' ? 'Новая игра' : mode === 'current' ? 'Правила текущей игры' : 'Настройки игры'}</h1>
        <div className="row editor-heading-actions">
          <button type="button" onClick={onCancel} disabled={saving}>
            <ArrowLeft size={17} /> Назад
          </button>
          <button type="submit" className={canStart ? undefined : 'primary'} disabled={saving}>
            <Check size={18} /> {saving ? 'Сохранение…' : 'Сохранить'}
          </button>
          {canStart && (
            <button type="submit" value="start" className="primary" disabled={saving}>
              Сохранить и запустить <ChevronRight size={17} />
            </button>
          )}
        </div>
      </div>
      {mode === 'current' && (
        <label className="editor-toggle">
          <input type="checkbox" checked={saveForFuture} disabled={saving}
            onChange={(e) => setSaveForFuture(e.currentTarget.checked)} />
          Сохранить правила и для следующих запусков
        </label>
      )}
      {error && (
        <p className="editor-error" role="alert">
          {error}
        </p>
      )}
      <fieldset disabled={saving} className="editor-layout">
        <section className="panel editor-sidebar" aria-label="Правила игры">
          <label className="editor-field">
            <span>Название игры</span>
            <input
              value={rules.name}
              disabled={Boolean(live)}
              onChange={(event) => setRules({ ...rules, name: event.currentTarget.value })}
            />
          </label>
          <div className="editor-stage-section">
            <div className="row between editor-subheading">
              <h2>Этапы</h2>
              {!live && (
                <button
                  type="button"
                  className="icon"
                  aria-label="Добавить этап"
                  title="Добавить этап"
                  onClick={addStage}
                >
                  <Plus size={19} />
                </button>
              )}
            </div>
            <ol className="editor-stage-list">
              {rules.stages.map((item, i) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="editor-stage-button"
                    aria-pressed={i === index}
                    onClick={() => setSelected(item.id)}
                  >
                    <span className="editor-stage-number">{i + 1}</span>
                    <span className="editor-stage-name">{item.title || 'Без названия'}</span>
                    <ChevronRight size={17} />
                  </button>
                </li>
              ))}
            </ol>
          </div>
          <label className="editor-field">
            <span>Призовые доли, %</span>
            <input
              value={shares}
              onChange={(event) => setShares(event.currentTarget.value)}
              aria-describedby="editor-shares-help"
            />
          </label>
          <p id="editor-shares-help" className="muted editor-note">
            По порядку мест, через косую черту. Например, 60 / 40. Сумма долей — 100%.
          </p>
          <section className="editor-awards" aria-label="Денежные награды">
            <div className="row between editor-subheading">
              <h2>Денежные награды</h2>
              <button
                type="button"
                className="icon"
                aria-label="Добавить вид награды"
                title="Добавить вид награды"
                onClick={() => setRules({ ...rules, awardTypes: [...types, { id: uid(), name: '', amount: NaN }] })}
              >
                <Plus size={19} />
              </button>
            </div>
            <p className="muted">Задайте цену за штуку. Количество можно отметить после любого этапа.</p>
            {types.map((type) => (
              <fieldset key={type.id} className="editor-award" disabled={assigned.has(type.id)}>
                <label className="editor-field">
                  <span>Название</span>
                  <input
                    placeholder="Баунти"
                    value={type.name}
                    onChange={(event) => updateAwardType(type.id, { name: event.currentTarget.value })}
                  />
                </label>
                <NumberField
                  label="Цена, ₽"
                  value={type.amount}
                  min={1}
                  onChange={(amount) => updateAwardType(type.id, { amount })}
                />
                {assigned.has(type.id) ? (
                  <span className="muted" title="Награда уже начислена">
                    <LockKeyhole size={16} aria-label="Награда уже начислена" />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="icon danger"
                    aria-label={`Удалить вид награды «${type.name}»`}
                    onClick={() => setRules({ ...rules, awardTypes: types.filter((item) => item.id !== type.id) })}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </fieldset>
            ))}
            {assigned.size > 0 && <p className="muted">Цена и название уже начисленных наград зафиксированы.</p>}
          </section>
        </section>
        <section className="panel editor-detail" aria-label={`Настройки этапа ${index + 1}`}>
          <div className="row between editor-subheading">
            <h2>Этап {index + 1}</h2>
            {!live && rules.stages.length > 1 && (
              <div className="editor-tools row">
                <button
                  type="button"
                  className="icon"
                  title="Поднять этап"
                  aria-label="Поднять этап"
                  disabled={index === 0}
                  onClick={() => setRules({ ...rules, stages: moveItem(rules.stages, index, -1) })}
                >
                  <ArrowUp size={17} />
                </button>
                <button
                  type="button"
                  className="icon"
                  title="Опустить этап"
                  aria-label="Опустить этап"
                  disabled={index === rules.stages.length - 1}
                  onClick={() => setRules({ ...rules, stages: moveItem(rules.stages, index, 1) })}
                >
                  <ArrowDown size={17} />
                </button>
                <button
                  type="button"
                  className="icon danger"
                  title="Удалить этап"
                  aria-label="Удалить этап"
                  onClick={removeStage}
                >
                  <Trash2 size={17} />
                </button>
              </div>
            )}
          </div>
          {startedStage && (
            <p className="editor-lock-note muted">
              <LockKeyhole size={15} />
              {completedStage
                ? 'Настройки пройденного этапа зафиксированы.'
                : 'Можно менять только будущие уровни и перерывы.'}
            </p>
          )}
          <fieldset className="editor-stage-fields" disabled={startedStage}>
            <label className="editor-field">
              <span>Название этапа</span>
              <input value={stage.title} onChange={(event) => updateStage({ title: event.currentTarget.value })} />
            </label>
            <NumberField
              label="Стартовый стек"
              value={stage.stack}
              min={1}
              onChange={(stack) => updateStage({ stack })}
            />
            <NumberField label="Вход, ₽" value={stage.price} onChange={(price) => updateStage({ price })} />
            <label className="editor-toggle">
              <input
                type="checkbox"
                checked={stage.rebuys}
                onChange={(event) => updateStage({ rebuys: event.currentTarget.checked })}
              />
              Разрешить ребаи
            </label>
            {stage.rebuys && (
              <>
                <NumberField label="Ребай, ₽" value={stage.rebuy} onChange={(rebuy) => updateStage({ rebuy })} />
                <NumberField
                  label="Стек ребая"
                  value={stage.chips}
                  min={1}
                  onChange={(chips) => updateStage({ chips })}
                />
                <NumberField
                  label="Последний уровень ребаев"
                  value={stage.until}
                  min={1}
                  onChange={(until) => updateStage({ until })}
                />
              </>
            )}
          </fieldset>
          <div className="editor-schedule">
            <div className="row between editor-subheading">
              <h2>Блайнды и перерывы</h2>
            </div>
            <ol className="editor-levels">
              {stage.levels.map((level, i) => {
                const locked = i < lockedCount
                const title = level.rest ? 'Перерыв' : `Уровень ${++levelNumber}`
                return (
                  <li key={level.id} className={level.rest ? 'editor-rest' : ''}>
                    <fieldset className="editor-level" disabled={locked} aria-label={title}>
                      <span className="editor-interval-name" aria-hidden="true">
                        {level.rest && <Coffee size={17} />} {title}
                      </span>
                      <div className="editor-blinds">
                        {!level.rest && (
                          <>
                            <NumberField
                              label="Малый"
                              value={level.sb}
                              min={1}
                              onChange={(sb) => updateLevel(level.id, { sb })}
                            />
                            <NumberField
                              label="Большой"
                              value={level.bb}
                              min={1}
                              onChange={(bb) => updateLevel(level.id, { bb })}
                            />
                          </>
                        )}
                        <NumberField
                          label="Минуты"
                          value={level.min}
                          min={0}
                          minutes
                          onChange={(min) => updateLevel(level.id, { min })}
                        />
                      </div>
                      {locked ? (
                        <span className="editor-level-lock muted">
                          <LockKeyhole size={16} />
                          <span className="editor-sr">Зафиксирован</span>
                        </span>
                      ) : (
                        <div className="editor-tools row">
                          <button
                            type="button"
                            className="icon"
                            title="Переместить выше"
                            aria-label={`${title} выше`}
                            disabled={i <= lockedCount}
                            onClick={() => updateStage({ levels: moveItem(stage.levels, i, -1) })}
                          >
                            <ArrowUp size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon"
                            title="Переместить ниже"
                            aria-label={`${title} ниже`}
                            disabled={i === stage.levels.length - 1}
                            onClick={() => updateStage({ levels: moveItem(stage.levels, i, 1) })}
                          >
                            <ArrowDown size={16} />
                          </button>
                          <button
                            type="button"
                            className="icon danger"
                            title="Удалить интервал"
                            aria-label={`Удалить: ${title}`}
                            disabled={!level.rest && playable.length === 1}
                            onClick={() =>
                              updateStage({ levels: stage.levels.filter((item) => item.id !== level.id) })
                            }
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      )}
                    </fieldset>
                  </li>
                )
              })}
            </ol>
            {!completedStage && (
              <div className="row editor-add">
                <button
                  type="button"
                  onClick={() => updateStage({ levels: [...stage.levels, makeLevel(playable.at(-1))] })}
                >
                  <Plus size={17} /> Уровень
                </button>
                <button type="button" onClick={addBreak}>
                  <Coffee size={17} /> Перерыв
                </button>
              </div>
            )}
          </div>
        </section>
      </fieldset>
    </form>
  )
}
