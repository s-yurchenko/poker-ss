import { z } from 'zod'
import { fullyDistributed, percentagePrizes, prizeRecipients } from '../../domain/game.ts'
import { validateAwards, validateRules } from '../../domain/validation.ts'
import type { Game, Rules, Template } from '../../shared/types.ts'

const name = z.string().refine((value) => value.trim().length > 0)
const key = name.refine((value) => !['__proto__', 'constructor', 'prototype'].includes(value))
const whole = z.int().nonnegative()
const amounts = z.record(key, whole)

const levelSchema = z.strictObject({
  id: key,
  min: z
    .number()
    .positive()
    .max(Number.MAX_SAFE_INTEGER / 60_000),
  sb: whole,
  bb: whole,
  rest: z.boolean(),
})

const stageSchema = z.strictObject({
  id: key,
  title: name,
  stack: whole.positive(),
  price: whole,
  rebuys: z.boolean(),
  rebuy: whole,
  chips: whole,
  until: whole,
  levels: z.array(levelSchema).min(1),
})

const rulesSchema = z.strictObject({
  schemaVersion: z.literal(1),
  name,
  shares: z.array(z.number().min(0).max(100)),
  stages: z.array(stageSchema).min(1),
  awardTypes: z.array(z.strictObject({ id: key, name, amount: whole.positive() })).optional(),
})

const templateSchema = z.strictObject({ id: key, rules: rulesSchema })

const clockPoint = z.strictObject({
  index: whole,
  remainingMs: whole,
  running: z.boolean(),
  savedAt: whole,
  warned: z.boolean(),
})

const actionSchema = z.strictObject({
  id: key,
  type: z.enum(['buy', 'rebuy', 'out', 'undo']),
  playerId: key,
  amount: whole,
  chips: whole,
  at: whole,
  targetId: key.optional(),
})

const gameSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: key,
  title: name,
  phase: z.literal('completed'),
  revision: whole,
  rules: rulesSchema,
  players: z.array(z.strictObject({ id: key, name })).min(1),
  rounds: z
    .array(
      z.strictObject({
        stageId: key,
        bonus: amounts,
        actions: z.array(actionSchema),
      }),
    )
    .min(1),
  clock: clockPoint.extend({ previous: clockPoint.optional() }).nullable(),
  bonus: amounts,
  awards: z.array(
    z.strictObject({
      id: key,
      playerId: key,
      name,
      amount: whole,
      typeId: key.optional(),
      count: whole.positive().optional(),
    }),
  ),
  prizes: amounts,
  percentages: z.record(key, z.number().min(0).max(100)).optional(),
  manual: z.boolean(),
  createdAt: whole,
  startedAt: whole,
  endedAt: whole,
  completedAt: whole,
})

const backupSchema = z.strictObject({
  format: z.literal('poker-ss'),
  formatVersion: z.literal(1),
  templates: z.array(templateSchema),
  games: z.array(z.strictObject({ game: gameSchema, initialRules: rulesSchema })),
})

function unique(ids: string[]): boolean {
  return new Set(ids).size === ids.length
}

function checkCompleted(game: z.infer<typeof gameSchema>): void {
  if (
    game.createdAt > game.startedAt ||
    game.startedAt > game.endedAt ||
    game.endedAt > game.completedAt ||
    game.clock?.running
  ) {
    throw new Error('Некорректные отметки времени завершённой игры')
  }
  const players = new Set(game.players.map((player) => player.id))
  if (players.size !== game.players.length) throw new Error('В итогах повторяются участники')
  validateAwards(game.awards, game.players, game.rules.awardTypes)
  const assertPlayers = (ids: Iterable<string>) => {
    for (const id of ids) {
      if (!players.has(id)) throw new Error('История содержит ссылку на неизвестного участника')
    }
  }
  assertPlayers(Object.keys(game.bonus))
  assertPlayers(Object.keys(game.prizes))
  assertPlayers(Object.keys(game.percentages ?? {}))
  if (
    game.rounds.length !== game.rules.stages.length ||
    game.rounds.some((round, index) => round.stageId !== game.rules.stages[index]?.id)
  ) {
    throw new Error('Журнал содержит неизвестные или перепутанные этапы')
  }
  const lastStage = game.rules.stages[game.rounds.length - 1]
  if (
    game.clock &&
    (!lastStage ||
      !lastStage.levels[game.clock.index] ||
      (game.clock.previous && !lastStage.levels[game.clock.previous.index]))
  ) {
    throw new Error('Таймер содержит ссылку на неизвестный интервал')
  }

  const actionIds = new Set<string>()
  let fees = 0n
  for (const [index, round] of game.rounds.entries()) {
    const stage = game.rules.stages[index]
    assertPlayers(Object.keys(round.bonus))
    assertPlayers(round.actions.map((action) => action.playerId))
    const actions = new Map<string, z.infer<typeof actionSchema>>()
    const undone = new Set<string>()
    const bought = new Set<string>()
    const out = new Set<string>()
    const nextStart = game.rounds[index + 1]?.actions[0]?.at ?? game.endedAt
    let previousAt = index === 0 ? game.startedAt : game.rounds[index - 1].actions[0].at
    for (const action of round.actions) {
      if (
        action.at < previousAt ||
        action.at > game.completedAt ||
        (action.type !== 'undo' && action.at > nextStart)
      ) {
        throw new Error('В журнале нарушен порядок времени действий')
      }
      previousAt = action.at
      if (actionIds.has(action.id)) throw new Error('В журнале повторяются действия')
      actionIds.add(action.id)
      if (action.type === 'buy') {
        if (bought.has(action.playerId) || actions.size !== bought.size) {
          throw new Error('В этапе нарушен порядок первоначальных баев')
        }
        bought.add(action.playerId)
        if (action.amount !== stage.price || action.chips !== stage.stack + (round.bonus[action.playerId] ?? 0)) {
          throw new Error('В журнале некорректная запись первоначального бая')
        }
      }
      if (action.type !== 'buy' && bought.size !== players.size) {
        throw new Error('Действие записано до первоначальных баев')
      }
      if (action.type === 'out' || action.type === 'rebuy') {
        if (out.has(action.playerId) || out.size >= players.size - 1) {
          throw new Error('Действие невозможно после вылета игрока или определения победителя')
        }
      }
      if (action.type === 'out') out.add(action.playerId)
      if (
        action.type === 'rebuy' &&
        (!stage.rebuys || action.amount !== stage.rebuy || action.chips !== stage.chips)
      ) {
        throw new Error('В журнале некорректная запись ребая')
      }
      if (action.type === 'undo') {
        const original = action.targetId && actions.get(action.targetId)
        if (
          !original ||
          original.playerId !== action.playerId ||
          (original.type !== 'rebuy' && original.type !== 'out') ||
          undone.has(original.id)
        ) {
          throw new Error('В журнале некорректная отмена действия')
        }
        undone.add(original.id)
        if (original.type === 'out') {
          if (action.at > nextStart) throw new Error('Вылет отменён после завершения этапа')
          out.delete(action.playerId)
        }
      } else if (action.targetId !== undefined) {
        throw new Error('В журнале неверная ссылка на отменяемое действие')
      }
      if ((action.type === 'out' || action.type === 'undo') && (action.amount !== 0 || action.chips !== 0)) {
        throw new Error('Вылет или отмена содержат неподходящую сумму')
      }
      actions.set(action.id, action)
    }
    if (bought.size !== players.size) throw new Error('В этапе отсутствуют первоначальные баи')
    for (const action of round.actions) {
      if ((action.type === 'buy' || action.type === 'rebuy') && !undone.has(action.id)) {
        fees += BigInt(action.amount)
      }
    }
  }
  const awards = game.awards.reduce((total, award) => total + BigInt(award.amount), 0n)
  const prizes = Object.values(game.prizes).reduce((total, prize) => total + BigInt(prize), 0n)
  if (fees > BigInt(Number.MAX_SAFE_INTEGER) || awards + prizes !== fees) {
    throw new Error('Выплаты в истории не совпадают с банком')
  }
  if (game.percentages) {
    const recipients = prizeRecipients(game)
    const recipientIds = new Set(recipients)
    if (
      !game.manual ||
      prizes === 0n ||
      !fullyDistributed(game.percentages) ||
      Object.keys(game.percentages).some((id) => !recipientIds.has(id))
    ) {
      throw new Error('Призовые доли в истории должны распределять 100% остатка между получателями')
    }
    const expected = percentagePrizes(
      Number(prizes),
      recipients.map((id) => [id, game.percentages?.[id] ?? 0]),
    )
    if (game.players.some(({ id }) => (game.prizes[id] ?? 0) !== (expected[id] ?? 0))) {
      throw new Error('Выплаты в истории не соответствуют указанным долям')
    }
  }
}

export function readTemplate(data: unknown): Template {
  const parsed = templateSchema.safeParse(data)
  if (!parsed.success) throw new Error('Формат настроек игры не поддерживается')
  validateRules(parsed.data.rules)
  return parsed.data
}

export function readBackup(data: unknown): {
  templates: Template[]
  games: { game: Game; initialRules: Rules }[]
} {
  const parsed = backupSchema.safeParse(data)
  if (!parsed.success) throw new Error('Формат файла Poker SS не поддерживается')
  const { templates, games } = parsed.data
  if (!unique(templates.map((template) => template.id)) || !unique(games.map(({ game }) => game.id))) {
    throw new Error('В файле Poker SS повторяются идентификаторы')
  }
  for (const template of templates) validateRules(template.rules)
  for (const { game, initialRules } of games) {
    validateRules(initialRules)
    validateRules(game.rules)
    checkCompleted(game)
  }
  return { templates, games }
}
