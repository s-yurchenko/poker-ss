import type { Award, AwardType, Player, Rules } from '../shared/types.ts'

export function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export function record(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function identifier(value: unknown): value is string {
  return label(value) && !['__proto__', 'constructor', 'prototype'].includes(value)
}

function fields(value: unknown, names: readonly string[]): value is Record<string, unknown> {
  return (
    record(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  )
}

export function validateAwardTypes(types: unknown): asserts types is AwardType[] {
  requireThat(Array.isArray(types), 'Проверьте список денежных наград.')
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const type of types) {
    requireThat(
      fields(type, ['id', 'name', 'amount']) && identifier(type.id) && label(type.name),
      'Укажите название денежной награды.',
    )
    requireThat(amount(type.amount) && type.amount > 0, 'Укажите цену награды в целых рублях больше нуля.')
    const name = type.name.trim().toLowerCase()
    requireThat(!ids.has(type.id) && !names.has(name), 'Названия и идентификаторы наград должны быть уникальными.')
    ids.add(type.id)
    names.add(name)
  }
}

export function validateRules(rules: unknown): asserts rules is Rules {
  const keys = ['schemaVersion', 'name', 'shares', 'stages']
  if (record(rules) && Object.hasOwn(rules, 'awardTypes')) {
    keys.push('awardTypes')
    validateAwardTypes(rules.awardTypes)
  }
  requireThat(
    fields(rules, keys) && rules.schemaVersion === 1 && label(rules.name),
    'Укажите название и версию правил игры.',
  )
  const { shares, stages } = rules
  requireThat(Array.isArray(shares) && shares.length > 0, 'Укажите призовые доли.')
  for (const share of shares) {
    requireThat(
      typeof share === 'number' && Number.isFinite(share) && share > 0 && share <= 100,
      'Призовая доля должна быть больше нуля и не больше 100%.',
    )
  }
  requireThat(
    Math.abs(shares.reduce((sum: number, share: number) => sum + share, 0) - 100) < 1e-10,
    'Сумма призовых долей должна быть равна 100%.',
  )
  requireThat(Array.isArray(stages) && stages.length > 0, 'Добавьте хотя бы один этап.')

  const stageIds = new Set<string>()
  for (const stage of stages) {
    requireThat(
      fields(stage, ['id', 'title', 'stack', 'price', 'rebuys', 'rebuy', 'chips', 'until', 'levels']) &&
        identifier(stage.id) &&
        label(stage.title),
      'Укажите идентификатор и название этапа.',
    )
    requireThat(!stageIds.has(stage.id), 'Идентификаторы этапов должны быть уникальными.')
    stageIds.add(stage.id)
    requireThat(
      amount(stage.stack) && stage.stack > 0 && amount(stage.price),
      'Укажите положительный стартовый стек и стоимость входа в целых рублях.',
    )
    requireThat(
      typeof stage.rebuys === 'boolean' && amount(stage.rebuy) && amount(stage.chips) && amount(stage.until),
      'Проверьте параметры ребая.',
    )
    requireThat(Array.isArray(stage.levels) && stage.levels.length > 0, 'Добавьте расписание этапа.')

    const levelIds = new Set<string>()
    let levels = 0
    for (const interval of stage.levels) {
      requireThat(
        fields(interval, ['id', 'min', 'sb', 'bb', 'rest']) &&
          identifier(interval.id) &&
          typeof interval.rest === 'boolean',
        'Проверьте тип и идентификатор интервала.',
      )
      requireThat(!levelIds.has(interval.id), 'Идентификаторы интервалов этапа должны быть уникальными.')
      levelIds.add(interval.id)
      requireThat(
        typeof interval.min === 'number' &&
          Number.isSafeInteger(interval.min * 60_000) &&
          interval.min > 0 &&
          amount(interval.sb) &&
          amount(interval.bb),
        'Укажите корректные длительность и блайнды интервала.',
      )
      if (!interval.rest) {
        requireThat(
          interval.sb > 0 && interval.bb >= interval.sb,
          'Большой блайнд должен быть не меньше положительного малого блайнда.',
        )
        levels++
      }
    }
    requireThat(
      levels > 0 && !stage.levels[0].rest && !stage.levels.at(-1)?.rest,
      'Расписание должно начинаться и заканчиваться игровым уровнем.',
    )
    if (stage.rebuys) {
      requireThat(
        stage.chips > 0 && stage.until >= 1 && stage.until <= levels,
        'Укажите размер стека ребая и номер последнего уровня ребаев.',
      )
    }
  }
}

export function validatePlayers(players: unknown): asserts players is Player[] {
  requireThat(Array.isArray(players), 'Укажите список участников.')
  const ids = new Set<string>()
  for (const player of players) {
    requireThat(
      fields(player, ['id', 'name']) && identifier(player.id) && label(player.name),
      'Укажите идентификатор и имя участника.',
    )
    requireThat(!ids.has(player.id), 'Идентификаторы участников должны быть уникальными.')
    ids.add(player.id)
  }
}

export function playerAmounts(value: unknown, players: Player[], message: string): Record<string, number> {
  requireThat(record(value), message)
  const ids = new Set(players.map((player) => player.id))
  return Object.fromEntries(
    Object.entries(value).map(([id, sum]) => {
      requireThat(ids.has(id) && amount(sum), message)
      return [id, sum]
    }),
  )
}

export function validateAwards(
  awards: unknown,
  players: Player[],
  types: AwardType[] = [],
): asserts awards is Award[] {
  requireThat(Array.isArray(awards), 'Укажите список денежных наград.')
  const ids = new Set<string>()
  const counted = new Set<string>()
  const playerIds = new Set(players.map((player) => player.id))
  for (const award of awards) {
    const keys = ['id', 'playerId', 'name', 'amount']
    const byCount = record(award) && Object.hasOwn(award, 'typeId')
    if (byCount) keys.push('typeId', 'count')
    requireThat(
      fields(award, keys) &&
        identifier(award.id) &&
        typeof award.playerId === 'string' &&
        playerIds.has(award.playerId) &&
        label(award.name) &&
        amount(award.amount),
      'Проверьте получателя, название и сумму денежной награды.',
    )
    requireThat(!ids.has(award.id), 'Идентификаторы наград должны быть уникальными.')
    ids.add(award.id)
    if (byCount) {
      const type = types.find((item) => item.id === award.typeId)
      requireThat(
        type &&
          award.name === type.name &&
          amount(award.count) &&
          award.count > 0 &&
          award.amount === type.amount * award.count,
        'Проверьте вид награды, количество и сумму начисления.',
      )
      const pair = JSON.stringify([type.id, award.playerId])
      requireThat(!counted.has(pair), 'Количество одной награды указано для игрока дважды.')
      counted.add(pair)
    }
  }
}
