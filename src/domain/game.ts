import type {
  Action,
  Clock,
  ClockPoint,
  Command,
  Game,
  Phase,
  Player,
  Round,
  Rules,
  Row,
  Stage,
  Totals,
} from '../shared/types.ts'
import {
  amount,
  identifier,
  label,
  playerAmounts,
  record,
  requireThat,
  validateAwardTypes,
  validateAwards,
  validatePlayers,
  validateRules,
} from './validation.ts'

export { validateRules } from './validation.ts'

export function createGame(id: string, rules: Rules, players: Player[], now: number): Game {
  requireThat(identifier(id) && validTime(now), 'Проверьте идентификатор и дату создания игры.')
  validateRules(rules)
  validatePlayers(players)
  return {
    schemaVersion: 1,
    id,
    title: rules.name,
    phase: 'draft',
    revision: 0,
    rules: structuredClone(rules),
    players: structuredClone(players),
    rounds: [],
    clock: null,
    bonus: {},
    awards: [],
    prizes: {},
    manual: false,
    createdAt: now,
    startedAt: null,
    endedAt: null,
    completedAt: null,
  }
}

function validTime(value: unknown): value is number {
  return amount(value) && value <= 8_640_000_000_000_000
}

function inPhase(game: Game, ...phases: Phase[]): void {
  requireThat(phases.includes(game.phase), 'Это действие недоступно на текущем шаге игры.')
}

function currentRound(game: Game): Round {
  const round = game.rounds.at(-1)
  requireThat(round, 'Сначала начните этап.')
  return round
}

function currentStage(game: Game): Stage {
  return game.rules.stages[game.rounds.length - 1]
}

function effectiveActions(round: Round): Action[] {
  const cancelled = new Set(
    round.actions.filter((action) => action.type === 'undo').map((action) => action.targetId),
  )
  return round.actions.filter((action) => action.type !== 'undo' && !cancelled.has(action.id))
}

function outPlayers(round: Round): string[] {
  return effectiveActions(round)
    .filter((action) => action.type === 'out')
    .map((action) => action.playerId)
}

function payments(game: Game): Map<string, number> {
  const totals = new Map<string, number>()
  for (const round of game.rounds) {
    for (const action of effectiveActions(round)) {
      if (action.type === 'buy' || action.type === 'rebuy') {
        totals.set(action.playerId, (totals.get(action.playerId) ?? 0) + action.amount)
      }
    }
  }
  return totals
}

function sum(values: Iterable<number>): number {
  let total = 0
  for (const value of values) {
    total += value
    requireThat(amount(total), 'Сумма превышает допустимый диапазон.')
  }
  return total
}

export function bank(game: Game): number {
  return sum(payments(game).values())
}

export function paid(game: Game, playerId: string): number {
  return payments(game).get(playerId) ?? 0
}

export function place(game: Game, playerId: string, roundIndex = game.rounds.length - 1): number | null {
  const round = game.rounds[roundIndex]
  if (!round || !game.players.some((player) => player.id === playerId)) return null
  const orderedOut = outPlayers(round)
  const index = orderedOut.indexOf(playerId)
  if (index >= 0) return game.players.length - index
  return orderedOut.length === game.players.length - 1 ? 1 : null
}

export function rebuys(game: Game, playerId: string): number {
  const round = game.rounds.at(-1)
  return round
    ? effectiveActions(round).filter((action) => action.type === 'rebuy' && action.playerId === playerId).length
    : 0
}

function ownAmount(values: Record<string, number>, id: string): number {
  return Object.hasOwn(values, id) ? values[id] : 0
}

function available(game: Game, pool: number): number {
  return pool - sum(game.awards.map((award) => award.amount))
}

export function settlement(game: Game): Totals {
  const fees = payments(game)
  const pool = sum(fees.values())
  const rows = game.players.map(({ id, name }): Row => {
    const playerFees = fees.get(id) ?? 0
    const prize = ownAmount(game.prizes, id)
    const award = sum(game.awards.filter((item) => item.playerId === id).map((item) => item.amount))
    const payout = sum([prize, award])
    return { playerId: id, name, fees: playerFees, prize, award, payout, net: payout - playerFees }
  })
  const winner = game.endedAt === null ? undefined : game.players.find((player) => place(game, player.id) === 1)
  return {
    rows,
    bank: pool,
    available: available(game, pool),
    balance: pool - sum(rows.map((row) => row.payout)),
    winnerId: winner?.id ?? null,
  }
}

function decimalWeights(weights: number[]): bigint[] {
  const parts = weights.map((weight) => {
    const [digits, exponent = '0'] = weight.toString().split('e')
    const [integer, fractional = ''] = digits.split('.')
    return { coefficient: BigInt(integer + fractional), scale: fractional.length - Number(exponent) }
  })
  const scale = Math.max(...parts.map((part) => part.scale))
  return parts.map((part) => part.coefficient * 10n ** BigInt(scale - part.scale))
}

function distribute(
  pool: number,
  recipients: string[],
  weights: bigint[],
  denominator: bigint,
  full: boolean,
): Record<string, number> {
  const prizes = weights.map((weight) => Number((BigInt(pool) * weight) / denominator))
  const allocated = sum(prizes)
  const leftover = full ? pool - allocated : 0
  return Object.fromEntries(recipients.map((id, index) => [id, prizes[index] + Number(index < leftover)]))
}

export function percentagePrizes(pool: number, shares: [string, number][]): Record<string, number> {
  if (!shares.length || pool <= 0) return {}
  requireThat(
    amount(pool) && shares.every(([, share]) => Number.isFinite(share) && share >= 0),
    'Проверьте призовые доли.',
  )
  const scaled = decimalWeights([...shares.map(([, share]) => share), 100])
  const hundred = scaled.pop()!
  const total = scaled.reduce((accumulator, weight) => accumulator + weight, 0n)
  const full = fullyDistributed(Object.fromEntries(shares))
  return distribute(
    pool,
    shares.map(([id]) => id),
    scaled,
    full ? total : hundred,
    full,
  )
}

export function prizeRecipients(game: Game): string[] {
  const round = game.rounds.at(-1)
  if (!round) return []
  const orderedOut = outPlayers(round)
  const inactive = new Set(orderedOut)
  const active = game.players.filter((player) => !inactive.has(player.id)).map((player) => player.id)
  return active.length > 1 ? active : [...active, ...orderedOut.reverse()].slice(0, game.rules.shares.length)
}

export function autoPrizes(game: Game): Record<string, number> {
  const pool = available(game, bank(game))
  const recipients = prizeRecipients(game)
  if (pool <= 0 || !recipients.length) return {}
  const withWinner = place(game, recipients[0]) === 1
  const weights = withWinner
    ? decimalWeights(game.rules.shares.slice(0, recipients.length))
    : recipients.map(() => 1n)
  const total = weights.reduce((accumulator, weight) => accumulator + weight, 0n)
  return distribute(pool, recipients, weights, total, true)
}

export function remaining(clock: ClockPoint, now: number): number {
  const elapsed = clock.running ? Math.max(0, now - clock.savedAt) : 0
  return Math.max(0, clock.remainingMs - elapsed)
}

function point(stage: Stage, index: number, running: boolean, now: number): ClockPoint {
  return { index, remainingMs: stage.levels[index].min * 60_000, running, savedAt: now, warned: false }
}

export function tick(game: Game, now: number): boolean {
  const clock = game.clock
  if (game.phase !== 'playing' || !clock?.running || remaining(clock, now) > 0) return false
  const stage = currentStage(game)
  let current: ClockPoint = clock
  while (current.running && remaining(current, now) === 0) {
    const nextIndex = current.index + 1
    const nextAt = current.savedAt + current.remainingMs
    current = stage.levels[nextIndex]
      ? point(stage, nextIndex, true, nextAt)
      : { ...current, remainingMs: 0, running: false, savedAt: nextAt }
  }
  const { previous: _previous, ...snapshot } = current as Clock
  game.clock = snapshot
  return true
}

function checkActivePlayer(game: Game, value: unknown): asserts value is string {
  requireThat(
    typeof value === 'string' && game.players.some((player) => player.id === value),
    'Участник не найден.',
  )
  const orderedOut = outPlayers(currentRound(game))
  requireThat(!orderedOut.includes(value), 'Участник уже выбыл из этапа.')
  requireThat(orderedOut.length < game.players.length - 1, 'Победитель этапа уже определён.')
}

function actionId(command: Command, playerId?: string): string {
  return playerId === undefined
    ? JSON.stringify([command.commandId])
    : JSON.stringify([command.commandId, playerId])
}

function editDraft(game: Game, payload: Record<string, unknown>): void {
  inPhase(game, 'draft')
  const { rules, players, bonus } = payload
  validateRules(rules)
  validatePlayers(players)
  const initialBonus = playerAmounts(bonus, players, 'Проверьте бонусные фишки участников.')
  game.rules = structuredClone(rules)
  game.title = rules.name
  game.players = structuredClone(players)
  game.bonus = initialBonus
}

function stageBonus(game: Game, value: unknown): Record<string, number> {
  const bonus = playerAmounts(value, game.players, 'Проверьте бонусные фишки участников.')
  const stage = game.rules.stages[game.rounds.length]
  requireThat(stage, 'Следующий этап не настроен.')
  requireThat(
    Object.values(bonus).every((chips) => amount(chips + stage.stack)),
    'Стартовый стек превышает допустимый диапазон.',
  )
  return bonus
}

function startStage(game: Game, command: Command, now: number): void {
  inPhase(game, 'draft', 'between_stages')
  requireThat(game.players.length >= 2, 'Для старта нужны хотя бы два участника.')
  const stage = game.rules.stages[game.rounds.length]
  requireThat(stage, 'Следующий этап не настроен.')
  const bonus = stageBonus(game, command.payload.bonus === undefined ? game.bonus : command.payload.bonus)
  requireThat(
    amount(bank(game) + stage.price * game.players.length),
    'Сумма взносов превышает допустимый диапазон.',
  )
  const actions = game.players.map((player): Action => {
    return {
      id: actionId(command, player.id),
      type: 'buy',
      playerId: player.id,
      amount: stage.price,
      chips: stage.stack + ownAmount(bonus, player.id),
      at: now,
    }
  })
  game.rounds.push({ stageId: stage.id, bonus, actions })
  game.clock = point(stage, 0, true, now)
  game.bonus = {}
  game.phase = 'playing'
  game.startedAt ??= now
}

function finishStage(game: Game, now: number): void {
  inPhase(game, 'playing')
  game.clock = null
  if (game.rounds.length < game.rules.stages.length) {
    game.phase = 'between_stages'
    return
  }
  game.phase = 'settlement'
  game.endedAt = now
  game.prizes = autoPrizes(game)
}

function sameFields<T extends object, K extends keyof T>(left: T, right: T, fields: readonly K[]): boolean {
  return fields.every((field) => left[field] === right[field])
}

function sameLevels(left: Stage['levels'], right: Stage['levels']): boolean {
  return (
    left.length === right.length &&
    left.every((level, index) => sameFields(level, right[index], ['id', 'min', 'sb', 'bb', 'rest']))
  )
}

const fixedStageFields = ['id', 'title', 'stack', 'price', 'rebuys', 'rebuy', 'chips', 'until'] as const

function editRules(game: Game, value: unknown): void {
  inPhase(game, 'playing', 'between_stages')
  validateRules(value)
  const original = game.rules
  requireThat(
    value.name === original.name && value.stages.length === original.stages.length,
    'Во время игры можно менять будущие уровни и этапы, призовые доли и настройки наград.',
  )
  validateAwards(game.awards, game.players, value.awardTypes)
  for (const [index, stage] of original.stages.entries()) {
    const revised = value.stages[index]
    requireThat(stage.id === revised.id, 'Порядок и идентификаторы этапов игры должны сохраняться.')
    if (index >= game.rounds.length) continue
    const clock = game.clock
    if (index !== game.rounds.length - 1 || !clock) {
      requireThat(
        sameFields(stage, revised, fixedStageFields) && sameLevels(stage.levels, revised.levels),
        'Правила завершённого этапа зафиксированы.',
      )
      continue
    }
    const boundary = Math.max(clock.index, clock.previous?.index ?? 0)
    requireThat(
      sameFields(stage, revised, fixedStageFields) &&
        sameLevels(stage.levels.slice(0, boundary + 1), revised.levels.slice(0, boundary + 1)),
      'На открытом этапе можно менять только будущие уровни.',
    )
  }
  game.rules = structuredClone(value)
}

function editClock(game: Game, command: Command, now: number): void {
  inPhase(game, 'playing')
  const clock = game.clock
  requireThat(clock, 'Таймер недоступен.')
  const left = remaining(clock, now)
  switch (command.type) {
    case 'timer.pause':
      requireThat(clock.running, 'Таймер уже на паузе.')
      Object.assign(clock, { remainingMs: left, savedAt: now, running: false })
      break
    case 'timer.resume':
      requireThat(
        outPlayers(currentRound(game)).length < game.players.length - 1,
        'Победитель этапа уже определён.',
      )
      requireThat(!clock.running && left > 0, 'Задайте время перед продолжением отсчёта.')
      Object.assign(clock, { savedAt: now, running: true })
      break
    case 'timer.adjust': {
      const { minutes } = command.payload
      requireThat(minutes === 1 || minutes === -1, 'Поправка времени должна быть равна одной минуте.')
      const remainingMs = Math.max(0, left + minutes * 60_000)
      requireThat(amount(remainingMs), 'Остаток времени превышает допустимый диапазон.')
      Object.assign(clock, { remainingMs, savedAt: now, running: clock.running && remainingMs > 0 })
      break
    }
    case 'timer.jump': {
      const { index } = command.payload
      const stage = currentStage(game)
      requireThat(
        amount(index) && index < stage.levels.length && index !== clock.index,
        'Выберите другой интервал расписания.',
      )
      const { previous: _previous, ...snapshot } = clock
      game.clock = {
        ...point(stage, index, clock.running, now),
        previous: { ...snapshot, remainingMs: left, savedAt: now },
      }
      break
    }
    case 'timer.undo':
      requireThat(clock.previous, 'Нет ручного перехода для отмены.')
      game.clock = {
        ...clock.previous,
        savedAt: now,
        running: clock.previous.running && outPlayers(currentRound(game)).length < game.players.length - 1,
      }
      break
  }
}

function addRebuy(game: Game, command: Command, now: number): void {
  inPhase(game, 'playing')
  const { playerId, expectedRebuyCount } = command.payload
  checkActivePlayer(game, playerId)
  const stage = currentStage(game)
  requireThat(stage.rebuys, 'На этом этапе ребаи отключены.')
  requireThat(
    expectedRebuyCount === rebuys(game, playerId),
    'Число ребаев изменилось. Проверьте уже записанные покупки.',
  )
  requireThat(amount(bank(game) + stage.rebuy), 'Сумма взносов превышает допустимый диапазон.')
  currentRound(game).actions.push({
    id: actionId(command),
    type: 'rebuy',
    playerId,
    amount: stage.rebuy,
    chips: stage.chips,
    at: now,
  })
}

function eliminatePlayer(game: Game, command: Command, now: number): void {
  inPhase(game, 'playing')
  const { playerId } = command.payload
  checkActivePlayer(game, playerId)
  const round = currentRound(game)
  round.actions.push({ id: actionId(command), type: 'out', playerId, amount: 0, chips: 0, at: now })
  if (game.clock && outPlayers(round).length === game.players.length - 1) {
    Object.assign(game.clock, { remainingMs: remaining(game.clock, now), savedAt: now, running: false })
  }
}

function undoAction(game: Game, command: Command, now: number): void {
  inPhase(game, 'playing', 'between_stages', 'settlement')
  const wanted = command.payload.actionId
  requireThat(label(wanted), 'Выберите действие для отмены.')
  const round = game.rounds.find((candidate) => candidate.actions.some((action) => action.id === wanted))
  const target = round && effectiveActions(round).find((action) => action.id === wanted)
  requireThat(round && target, 'Действие не найдено или уже отменено.')
  requireThat(
    target.type === 'rebuy' || (target.type === 'out' && game.phase === 'playing' && round === currentRound(game)),
    'Отменить можно ребай или вылет на открытом этапе.',
  )
  round.actions.push({
    id: actionId(command),
    type: 'undo',
    playerId: target.playerId,
    targetId: target.id,
    amount: 0,
    chips: 0,
    at: now,
  })
}

export function totalShares(shares: Record<string, number>): number {
  return Object.values(shares).reduce((total, share) => total + share, 0)
}

export function fullyDistributed(shares: Record<string, number>): boolean {
  return Math.abs(totalShares(shares) - 100) < 1e-10
}

function checkedPercentages(game: Game, value: unknown): Record<string, number> | undefined {
  if (value === undefined) return
  requireThat(record(value), 'Проверьте призовые доли.')
  const ids = new Set(prizeRecipients(game))
  return Object.fromEntries(
    Object.entries(value).map(([id, share]) => {
      requireThat(
        ids.has(id) && typeof share === 'number' && Number.isFinite(share) && share >= 0,
        'Проверьте получателей и призовые доли.',
      )
      return [id, share]
    }),
  )
}

function editSettlement(game: Game, payload: Record<string, unknown>): void {
  inPhase(game, 'settlement')
  const { awards, prizes, manual, percentages, newAwardType } = payload
  let types = game.rules.awardTypes
  if (newAwardType !== undefined) {
    const extended = [...(types ?? []), newAwardType]
    validateAwardTypes(extended)
    types = extended
  }
  validateAwards(awards, game.players, types)
  const values = playerAmounts(prizes, game.players, 'Проверьте получателей и суммы призов в целых рублях.')
  requireThat(typeof manual === 'boolean', 'Укажите способ расчёта призов.')
  sum([...awards.map((award) => award.amount), ...Object.values(values)])
  const shares = checkedPercentages(game, percentages)
  if (shares) {
    requireThat(manual, 'Укажите ручной режим для изменённых призовых долей.')
    const pool = available({ ...game, awards }, bank(game))
    const expected = percentagePrizes(
      pool,
      prizeRecipients(game).map((id) => [id, ownAmount(shares, id)]),
    )
    requireThat(
      game.players.every(({ id }) => ownAmount(values, id) === ownAmount(expected, id)),
      'Выплаты не соответствуют указанным долям.',
    )
  }
  if (newAwardType !== undefined) game.rules.awardTypes = structuredClone(types)
  game.awards = structuredClone(awards)
  game.prizes = values
  game.manual = manual
  if (shares) game.percentages = shares
  else delete game.percentages
}

export function apply(game: Game, command: Command, now: number): void {
  requireThat(label(command.commandId) && record(command.payload), 'Некорректная команда игры.')
  requireThat(
    validTime(now) && now >= (game.endedAt ?? game.startedAt ?? game.createdAt),
    'Время действия предшествует началу текущего шага игры.',
  )
  switch (command.type) {
    case 'draft.edit':
      editDraft(game, command.payload)
      break
    case 'stage.bonus':
      inPhase(game, 'between_stages')
      game.bonus = stageBonus(game, command.payload.bonus)
      break
    case 'stage.awards': {
      inPhase(game, 'between_stages')
      const { awards } = command.payload
      validateAwards(awards, game.players, game.rules.awardTypes)
      requireThat(awards.every((award) => award.typeId), 'Разовые награды доступны при подведении итогов.')
      sum(awards.map((award) => award.amount))
      game.awards = structuredClone(awards)
      break
    }
    case 'stage.start':
      startStage(game, command, now)
      break
    case 'stage.finish':
      finishStage(game, now)
      break
    case 'rules.edit':
      editRules(game, command.payload.rules)
      break
    case 'timer.pause':
    case 'timer.resume':
    case 'timer.adjust':
    case 'timer.jump':
    case 'timer.undo':
      editClock(game, command, now)
      break
    case 'rebuy.add':
      addRebuy(game, command, now)
      break
    case 'player.out':
      eliminatePlayer(game, command, now)
      break
    case 'action.undo':
      undoAction(game, command, now)
      break
    case 'settlement.edit':
      editSettlement(game, command.payload)
      break
    case 'game.complete': {
      inPhase(game, 'settlement')
      const totals = settlement(game)
      requireThat(totals.available >= 0, 'Сумма наград превышает банк.')
      requireThat(
        totals.available === 0 || !game.percentages || fullyDistributed(game.percentages),
        'Сумма введённых призовых долей должна быть равна 100%.',
      )
      requireThat(totals.balance === 0, 'Проверьте выплаты. Весь банк должен быть распределён.')
      game.phase = 'completed'
      game.completedAt = now
      if (totals.available === 0) delete game.percentages
      break
    }
    default:
      throw new Error('Неизвестная команда игры.')
  }
}
