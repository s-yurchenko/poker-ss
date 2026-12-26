import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  apply,
  autoPrizes,
  bank,
  createGame,
  paid,
  percentagePrizes,
  place,
  prizeRecipients,
  rebuys,
  remaining,
  settlement,
  tick,
  validateRules,
} from '../src/domain/game.ts'
import type { Award, Game, Rules, Stage } from '../src/shared/types.ts'
import { readBackup } from '../src/server/storage/validation.ts'

function stage(id: string, rebuys: boolean): Stage {
  return {
    id,
    title: id,
    stack: rebuys ? 10_000 : 20_000,
    price: 500,
    rebuys,
    rebuy: 300,
    chips: 5_000,
    until: 2,
    levels: [
      { id: 'one', min: 10, sb: 25, bb: 50, rest: false },
      { id: 'break', min: 5, sb: 0, bb: 0, rest: true },
      { id: 'two', min: 10, sb: 50, bb: 100, rest: false },
      { id: 'three', min: 15, sb: 100, bb: 200, rest: false },
    ],
  }
}

function rules(stages = [stage('Фестиваль', true), stage('Турнир', false)]): Rules {
  return { schemaVersion: 1, name: 'Пятничный покер', stages, shares: [60, 40] }
}

const players = [
  { id: 'alex', name: 'Александр' },
  { id: 'dima', name: 'Дмитрий' },
  { id: 'ivan', name: 'Иван' },
  { id: 'petr', name: 'Пётр' },
]

function evening(config = rules(), roster = players) {
  const started = Date.UTC(2026, 11, 23)
  const game = createGame('evening', config, roster, started - 1000)
  let number = 0
  let lastTime = started
  function send(type: string, payload: Record<string, unknown> = {}, now = lastTime): void {
    apply(
      game,
      {
        type,
        payload,
        gameId: game.id,
        expectedRevision: -1,
        commandId: String(++number),
      },
      now,
    )
    lastTime = now
  }
  return { game, send, started }
}

function eliminate(send: ReturnType<typeof evening>['send'], ...ids: string[]): void {
  for (const playerId of ids) send('player.out', { playerId })
}

test('три этапа с бесплатным стартом, досрочным разделом и единым банком', () => {
  const { game, send } = evening(rules([
    { ...stage('Разминка', false), price: 0 },
    stage('Фестиваль', true),
    stage('Финал', false),
  ]))
  send('stage.start')
  assert.equal(bank(game), 0)
  assert.equal(game.rounds[0].actions[0].chips, 20_000)
  send('stage.finish')
  send('stage.start')
  eliminate(send, 'ivan', 'petr', 'alex')
  send('stage.finish')
  assert.equal(game.phase, 'between_stages')
  assert.equal(bank(game), 2000)
  send('stage.start')
  eliminate(send, 'petr', 'ivan')
  send('stage.finish')
  send('settlement.edit', {
    manual: true, percentages: { alex: 60, dima: 40 },
    prizes: { alex: 2400, dima: 1600 }, awards: [],
  })
  send('game.complete')
  assert.equal(place(game, 'dima', 1), 1)
  assert.equal(place(game, 'dima'), null)
  assert.equal(settlement(game).winnerId, null)
  assert.equal(bank(game), 4000)
  assert.equal(settlement(game).balance, 0)
})

test('контрольный таймер проходит перерыв, отметку ребаев и останавливается на 70-й минуте', () => {
  const first = stage('Фестиваль', true)
  first.levels = [25, 50, 100, 0, 150, 200, 300].map((sb, i) => ({
    id: 'level-' + i, sb, bb: sb * 2, min: !sb ? 5 : i === 6 ? 15 : 10, rest: !sb,
  }))
  first.until = 5
  const { game, send, started } = evening(rules([first]))
  send('stage.start')
  for (const [minute, index] of [[30, 3], [35, 4], [55, 6], [70, 6]]) {
    assert.ok(tick(game, started + minute * 60_000))
    assert.equal(game.clock?.index, index)
  }
  assert.equal(game.clock?.remainingMs, 0)
  assert.equal(game.clock?.running, false)
  assert.equal(game.phase, 'playing')
  assert.equal(bank(game), 2000)
  send('rebuy.add', { playerId: 'ivan', expectedRebuyCount: 0 }, started + 71 * 60_000)
  assert.equal(bank(game), 2300)
  assert.equal(game.clock?.running, false)
})

test('двухэтапный контрольный вечер сохраняет взносы, места, бонусы и выплаты', () => {
  const { game, send, started } = evening()
  assert.equal(bank(game), 0)
  assert.equal(game.phase, 'draft')
  send('stage.start')
  assert.equal(bank(game), 2_000)
  assert.equal(game.clock?.running, true)
  send('rebuy.add', { playerId: 'dima', expectedRebuyCount: 0 })
  assert.equal(bank(game), 2_300)
  assert.equal(tick(game, started + 25 * 60_000), true)
  assert.equal(game.clock?.index, 3)
  send('timer.pause', {}, started + 25 * 60_000)
  send('rebuy.add', { playerId: 'ivan', expectedRebuyCount: 0 })
  assert.equal(bank(game), 2_600)
  assert.equal(game.clock?.running, false)
  eliminate(send, 'petr', 'ivan', 'alex')
  assert.deepEqual(
    players.map((player) => place(game, player.id)),
    [2, 1, 3, 4],
  )
  send('stage.finish')
  assert.equal(game.phase, 'between_stages')
  assert.equal(bank(game), 2_600)
  send('stage.start', { bonus: { dima: 5_000, alex: 3_000, ivan: 1_000 } })
  assert.equal(bank(game), 4_600)
  assert.deepEqual(
    game.rounds[1].actions.map((action) => action.chips),
    [23_000, 25_000, 21_000, 20_000],
  )
  assert.equal(place(game, 'petr'), null)
  assert.throws(() => send('rebuy.add', { playerId: 'petr', expectedRebuyCount: 0 }), /ребаи отключены/)
  eliminate(send, 'petr', 'ivan', 'dima')
  const ended = started + 25 * 60_000 + 2000
  send('stage.finish', {}, ended)
  const awards: Award[] = [{ id: 'bounty', playerId: 'ivan', name: 'Баунти', amount: 600 }]
  send('settlement.edit', { awards, prizes: autoPrizes({ ...game, awards }), manual: false })
  const totals = settlement(game)
  assert.deepEqual(
    totals.rows.map((row) => [row.fees, row.payout, row.net]),
    [
      [1_000, 2_400, 1_400],
      [1_300, 1_600, 300],
      [1_300, 600, -700],
      [1_000, 0, -1_000],
    ],
  )
  assert.equal(totals.balance, 0)
  assert.equal(totals.winnerId, 'alex')
  assert.equal(place(game, 'dima', 0), 1)
  send('game.complete', {}, ended + 1000)
  assert.equal(game.phase, 'completed')
  assert.equal(game.revision, 0)
  assert.deepEqual(
    [game.createdAt, game.startedAt, game.endedAt, game.completedAt],
    [started - 1000, started, ended, ended + 1000],
  )
  assert.throws(() => send('settlement.edit', { awards: [], prizes: {}, manual: true }))
})

test('таймер фиксирует паузу, восстанавливает прежний остаток и оставляет этап открытым', () => {
  const { game, send, started } = evening()
  send('stage.start')
  const afterTwoMinutes = started + 120_000
  send('timer.pause', {}, afterTwoMinutes)
  assert.equal(remaining(game.clock!, afterTwoMinutes + 60_000), 480_000)
  send('timer.jump', { index: 2 }, afterTwoMinutes + 60_000)
  assert.equal(game.clock?.remainingMs, 600_000)
  send('timer.undo', {}, afterTwoMinutes + 120_000)
  assert.equal(game.clock?.index, 0)
  assert.equal(game.clock?.remainingMs, 480_000)
  assert.equal(game.clock?.running, false)
  send('timer.resume', {}, afterTwoMinutes + 120_000)
  assert.equal(tick(game, started + 12 * 60_000), true)
  assert.equal(game.clock?.index, 1)
  assert.equal(game.clock?.remainingMs, 300_000)
  assert.equal(tick(game, started + 17 * 60_000), true)
  assert.equal(game.clock?.index, 2)
  assert.equal(tick(game, started + 42 * 60_000), true)
  assert.equal(tick(game, started + 43 * 60_000), false)
  assert.equal(game.phase, 'playing')
  assert.equal(game.clock?.index, 3)
  assert.equal(game.clock?.remainingMs, 0)
  assert.equal(game.clock?.running, false)
  assert.equal(place(game, 'petr'), null)
})

test('ручной ноль и изменение будущих уровней сохраняют банк и текущий интервал', () => {
  const { game, send, started } = evening()
  send('stage.start')
  const configured = structuredClone(game.rules)
  configured.stages[0].levels[2].min = 15
  configured.stages[1].price = 400
  send('rules.edit', { rules: configured })
  configured.stages[0].levels[0].min = 20
  assert.throws(() => send('rules.edit', { rules: configured }), /будущие уровни/)
  assert.equal(game.clock?.remainingMs, 600_000)
  const almostOver = started + 560_000
  send('timer.adjust', { minutes: -1 }, almostOver)
  assert.equal(game.clock?.remainingMs, 0)
  assert.equal(tick(game, almostOver + 60_000), false)
  send('timer.jump', { index: 2 }, almostOver + 60_000)
  assert.equal(game.clock?.remainingMs, 900_000)
  assert.equal(game.clock?.running, false)
  assert.equal(bank(game), 2_000)
})

test('выборочная отмена старой покупки сохраняет остальные покупки и требует повторной сверки', () => {
  const { game, send } = evening()
  send('stage.start')
  send('rebuy.add', { playerId: 'ivan', expectedRebuyCount: 0 })
  const entry = game.rounds[0].actions.find((action) => action.type === 'rebuy')!
  assert.throws(() => send('rebuy.add', { playerId: 'ivan', expectedRebuyCount: 0 }), /Число ребаев изменилось/)
  for (let count = 0; count < 3; count++) send('rebuy.add', { playerId: 'dima', expectedRebuyCount: count })
  assert.equal(rebuys(game, 'dima'), 3)
  assert.equal(paid(game, 'dima'), 1_400)
  eliminate(send, 'petr')
  send('stage.finish')
  send('stage.start')
  send('stage.finish')
  assert.equal(bank(game), 5_200)
  send('action.undo', { actionId: entry.id })
  assert.equal(bank(game), 4_900)
  assert.equal(paid(game, 'ivan'), 1_000)
  assert.equal(paid(game, 'dima'), 1_900)
  assert.equal(place(game, 'petr', 0), 4)
  assert.equal(game.rounds[0].actions.at(-1)?.targetId, entry.id)
  assert.throws(() => send('action.undo', { actionId: entry.id }), /уже отменено/)
  assert.throws(() => send('game.complete'), /Весь банк/)
  send('settlement.edit', { awards: [], prizes: autoPrizes(game), manual: false })
  send('game.complete')
})

test('возврат игрока пересчитывает места без изменения банка и закрывается при переходе', () => {
  const { game, send } = evening()
  send('stage.start')
  eliminate(send, 'ivan', 'dima')
  const mistake = game.rounds[0].actions.find((action) => action.type === 'out')!
  assert.equal(place(game, 'dima'), 3)
  send('action.undo', { actionId: mistake.id })
  assert.equal(place(game, 'dima'), 4)
  assert.equal(place(game, 'ivan'), null)
  assert.equal(bank(game), 2_000)
  eliminate(send, 'alex', 'petr')
  assert.equal(game.clock?.running, false)
  assert.equal(place(game, 'ivan'), 1)
  const last = game.rounds[0].actions.at(-1)!
  send('stage.finish')
  assert.throws(() => send('action.undo', { actionId: last.id }), /открытом этапе/)
})

test('выплаты округляются по одному рублю, дробные доли точны, раздел без мест не создаёт победителя', () => {
  const config = rules([stage('Финал', true)])
  config.shares = [33.3, 33.3, 33.4]
  const { game, send } = evening(config)
  send('stage.start')
  eliminate(send, 'petr', 'ivan', 'dima')
  send('stage.finish')
  assert.deepEqual(game.prizes, { alex: 666, dima: 666, ivan: 668 })
  assert.equal(settlement(game).winnerId, 'alex')
  const early = evening(config)
  early.send('stage.start')
  eliminate(early.send, 'petr')
  early.send('stage.finish')
  assert.deepEqual(early.game.prizes, { alex: 667, dima: 667, ivan: 666 })
  assert.equal(settlement(early.game).winnerId, null)
  assert.deepEqual(
    players.map((player) => place(early.game, player.id)),
    [null, null, null, 4],
  )
})

test('шаблон и черновик независимы, бесплатный старт не растит банк, суммы проверяются', () => {
  const config = rules([stage('Финал', false)])
  config.stages[0].price = 0
  const { game, send } = evening(config)
  const edits = structuredClone(config)
  edits.stages[0].stack = 15_000
  send('draft.edit', { rules: edits, players, bonus: { alex: 3_000 } })
  send('stage.start')
  assert.equal(bank(game), 0)
  assert.equal(game.rounds[0].actions[0].chips, 18_000)
  assert.equal(config.stages[0].stack, 20_000)
  send('stage.finish')
  assert.throws(() => send('settlement.edit', { awards: [], prizes: { alex: 0.1 }, manual: true }), /целых/)
  assert.throws(() => send('settlement.edit', { awards: [], prizes: { stray: 1 }, manual: true }), /получателей/)
  assert.throws(() => send('settlement.edit', { awards: [], prizes: { alex: -1 }, manual: true }), /целых/)
  send('settlement.edit', { awards: [], prizes: { alex: 1 }, manual: true })
  assert.equal(settlement(game).balance, -1)
  assert.throws(() => send('game.complete'), /распределён/)
  send('settlement.edit', {
    awards: [{ id: 'a', name: 'Баунти', playerId: 'alex', amount: 1 }],
    prizes: {},
    manual: true,
  })
  assert.throws(() => send('game.complete'), /наград превышает/)
  send('settlement.edit', { awards: [], prizes: {}, manual: false })
  send('game.complete')
  assert.equal(game.phase, 'completed')
})

test('отклоняет посторонние типы данных, повторные идентификаторы и пустое расписание', () => {
  assert.throws(() => validateRules(null), /название/)
  const config = rules()
  config.stages.push(config.stages[0])
  assert.throws(() => validateRules(config), /уникальными/)
  const empty = rules()
  empty.stages[0].levels = []
  assert.throws(() => validateRules(empty), /расписание/)
  assert.throws(() => createGame('game', rules(), [players[0], players[0]], 0), /уникальными/)
  const { game, send } = evening(rules(), [])
  assert.throws(() => send('stage.start'), /два участника/)
  assert.equal(game.rounds.length, 0)
  assert.throws(() => send('rebuy.add', { playerId: 'alex', expectedRebuyCount: 0 }), /недоступно/)
})

test('сохраняет бонусы в подготовке следующего этапа и применяет их только на старте', () => {
  const { game, send } = evening()
  assert.throws(() => send('stage.bonus', { bonus: { alex: 100 } }), /недоступно/)
  send('stage.start')
  send('stage.finish')
  assert.throws(() => send('stage.bonus', { bonus: { alex: -100 } }), /бонусные/)
  send('stage.bonus', { bonus: { alex: 500 } })
  assert.equal(bank(game), 2_000)
  assert.equal(game.bonus.alex, 500)
  assert.equal(game.clock, null)
  send('stage.bonus', { bonus: { alex: 700 } })
  send('stage.start')
  assert.equal(game.rounds[1].actions[0].chips, 20_700)
  assert.equal(bank(game), 4_000)
})

test('счётчики наград за вечер переживают смену этапа, сверку и экспорт, но сбрасываются при повторе', () => {
  const bounty = { id: 'bounty', name: 'Баунти', amount: 100 }
  const config = { ...rules(), awardTypes: [bounty] }
  const { game, send } = evening(config)
  const first = { id: 'a', typeId: bounty.id, name: bounty.name, playerId: 'ivan', amount: 200, count: 2 }
  assert.throws(() => send('stage.awards', { awards: [first] }), /недоступно/)
  send('stage.start')
  send('stage.finish')
  send('stage.bonus', { bonus: { ivan: 500 } })
  send('stage.awards', { awards: [first] })
  assert.throws(() => send('rules.edit', { rules: rules() }), /награды/)
  const changed = { ...config, awardTypes: [{ ...bounty, amount: 150 }] }
  assert.throws(() => send('rules.edit', { rules: changed }), /награды/)
  assert.equal(bank(game), 2_000)
  send('stage.start')
  assert.equal(game.rounds[1].actions[2].chips, 20_500)
  eliminate(send, 'petr', 'ivan', 'dima')
  send('stage.finish')
  assert.deepEqual(game.prizes, { alex: 2_280, dima: 1_520 })
  const extra = { id: 'combo', name: 'Комбинация', amount: 50 }
  const awards = [
    { ...first, count: 3, amount: 300 },
    { ...first, id: 'b', playerId: 'alex', count: 1, amount: 100 },
    { id: 'c', playerId: 'ivan', typeId: extra.id, name: extra.name, count: 2, amount: 100 },
    { id: 'd', playerId: 'ivan', name: 'Баунти', amount: 100 },
  ]
  const prizes = autoPrizes({ ...game, awards })
  assert.deepEqual(prizes, { alex: 2_040, dima: 1_360 })
  send('settlement.edit', { awards, prizes, manual: false, newAwardType: extra })
  send('game.complete')
  const backup = {
    format: 'poker-ss', formatVersion: 1,
    templates: [{ id: 'template', rules: config }],
    games: [{ game, initialRules: config }],
  }
  const restored = readBackup(backup)
  const saved = restored.games[0].game
  assert.deepEqual(saved.awards, awards)
  assert.deepEqual(saved.rules.awardTypes, [bounty, extra])
  assert.deepEqual(restored.templates[0].rules.awardTypes, [bounty])
  assert.deepEqual(settlement(saved).rows.map((row) => row.payout), [2_140, 1_360, 500, 0])
  assert.deepEqual(evening(saved.rules).game.awards, [])
  game.awards[0].count = 2
  assert.throws(() => readBackup(backup), /количество/)
})

test('проверяет цены, количество, получателей и уникальность начислений по счётчику', () => {
  const type = { id: 'bounty', name: 'Баунти', amount: 100 }
  for (const amount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateRules({ ...rules(), awardTypes: [{ ...type, amount }] }), /цену/)
  }
  assert.throws(() => validateRules({ ...rules(), awardTypes: [{ ...type, name: ' ' }] }), /название/)
  assert.throws(
    () => validateRules({ ...rules(), awardTypes: [type, { ...type, id: 'two', name: ' баунти ' }] }),
    /уникальными/,
  )
  const { game, send } = evening({ ...rules(), awardTypes: [type] })
  send('stage.start')
  send('stage.finish')
  const award = { id: 'a', playerId: 'alex', name: type.name, typeId: type.id, count: 1, amount: 100 }
  for (const patch of [
    { count: 0, amount: 0 }, { count: -1 }, { count: 0.5, amount: 50 }, { amount: 200 },
    { name: 'Другая' }, { typeId: 'unknown' }, { playerId: 'unknown' },
  ]) {
    assert.throws(() => send('stage.awards', { awards: [{ ...award, ...patch }] }), /награды/)
  }
  assert.throws(() => send('stage.awards', { awards: [award, { ...award, id: 'b' }] }), /дважды/)
  assert.deepEqual(game.awards, [])
  send('stage.awards', { awards: [award] })
  send('stage.awards', { awards: [] })
  send('rules.edit', { rules: rules() })
  send('stage.start')
  send('stage.finish')
  assert.throws(() => send('settlement.edit', { awards: [award], prizes: {}, manual: false }), /награды/)
  assert.throws(
    () => send('settlement.edit', { awards: [award], newAwardType: type, prizes: { alex: -1 }, manual: true }),
    /призов/,
  )
  assert.equal(game.rules.awardTypes, undefined)
})

test('сохраняет точные доли и запрещает закрытие округлённого расчёта при долях выше 100%', () => {
  const config = rules([stage('Финал', false)])
  config.stages[0].price = 1
  const { game, send } = evening(config, players.slice(0, 2))
  send('stage.start')
  eliminate(send, 'dima')
  send('stage.finish')
  const percentages = { alex: 101, dima: 0 }
  assert.throws(
    () =>
      send('settlement.edit', {
        awards: [],
        prizes: { alex: 1, dima: 1 },
        manual: true,
        percentages,
      }),
    /соответствуют/,
  )
  send('settlement.edit', { awards: [], prizes: { alex: 2, dima: 0 }, manual: true, percentages })
  assert.deepEqual(game.percentages, percentages)
  assert.equal(settlement(game).balance, 0)
  assert.throws(() => send('game.complete'), /100%/)
  send('settlement.edit', { awards: [], prizes: { alex: 2, dima: 0 }, manual: true })
  assert.equal(game.percentages, undefined)
  send('game.complete')
})

test('досрочный раздел по процентам округляет выплаты только оставшимся и сохраняется в архиве', () => {
  const config = rules([stage('Финал', false)])
  const { game, send } = evening(config)
  send('stage.start')
  eliminate(send, 'petr')
  send('stage.finish')
  const share = 100 / 3
  const percentages = { alex: share, dima: share, ivan: share }
  const prizes = { alex: 667, dima: 667, ivan: 666 }
  assert.deepEqual(prizeRecipients(game), ['alex', 'dima', 'ivan'])
  assert.deepEqual(game.prizes, prizes)
  assert.throws(
    () =>
      send('settlement.edit', {
        awards: [],
        prizes: { alex: 666, dima: 667, ivan: 666, petr: 1 },
        manual: true,
        percentages,
      }),
    /соответствуют/,
  )
  send('settlement.edit', { awards: [], prizes, manual: true, percentages })
  send('game.complete')
  const backup = JSON.parse(
    JSON.stringify({
      format: 'poker-ss',
      formatVersion: 1,
      templates: [],
      games: [{ game, initialRules: config }],
    }),
  )
  const restored = readBackup(backup).games[0].game
  assert.deepEqual(restored.percentages, percentages)
  assert.equal(settlement(restored).winnerId, null)
  assert.equal(place(restored, 'petr'), 4)
  assert.deepEqual(
    settlement(restored).rows.map((row) => row.payout),
    [667, 667, 666, 0],
  )
})

test('при нехватке призёров сохраняет пропорцию первых мест после вычета нескольких наград', () => {
  const config = rules([stage('Финал', false)])
  config.shares = [50, 30, 20]
  const { game, send } = evening(config, players.slice(0, 2))
  send('stage.start')
  eliminate(send, 'dima')
  send('stage.finish')
  assert.deepEqual(game.prizes, { alex: 625, dima: 375 })
  const awards: Award[] = [
    { id: 'knockout', playerId: 'alex', name: 'Баунти', amount: 100 },
    { id: 'combination', playerId: 'alex', name: 'Лучшая комбинация', amount: 20 },
    { id: 'choice', playerId: 'dima', name: 'Награда стола', amount: 3 },
  ]
  const prizes = autoPrizes({ ...game, awards })
  assert.deepEqual(prizes, { alex: 549, dima: 328 })
  send('settlement.edit', { awards, prizes, manual: false })
  const total = settlement(game)
  assert.equal(total.available, 877)
  assert.equal(total.balance, 0)
  assert.deepEqual(
    total.rows.map((row) => [row.award, row.payout, row.net]),
    [
      [120, 669, 169],
      [3, 331, -169],
    ],
  )
})

test('награды в размере всего банка обнуляют призы и архивируются без долей для нулевого остатка', () => {
  const config = rules([stage('Финал', false)])
  const { game, send } = evening(config, players.slice(0, 2))
  send('stage.start')
  eliminate(send, 'dima')
  send('stage.finish')
  const awards = [{ id: 'all', playerId: 'dima', name: 'Награда', amount: 1_000 }]
  const prizes = autoPrizes({ ...game, awards })
  assert.deepEqual(prizes, {})
  send('settlement.edit', { awards, prizes, manual: true, percentages: { alex: 101, dima: 0 } })
  send('game.complete')
  assert.equal(game.percentages, undefined)
  assert.equal(settlement(game).winnerId, 'alex')
  assert.deepEqual(
    settlement(game).rows.map((row) => row.payout),
    [0, 1_000],
  )
})

test('округление сохраняет целые рубли у предела безопасного целого числа', () => {
  const config = rules([stage('Финал', true)])
  const pool = Number.MAX_SAFE_INTEGER
  config.stages[0].price = (pool - 1) / 2
  config.stages[0].rebuy = 1
  config.shares = [33.3, 66.7]
  const { game, send } = evening(config, players.slice(0, 2))
  send('stage.start')
  send('rebuy.add', { playerId: 'alex', expectedRebuyCount: 0 })
  assert.throws(() => send('rebuy.add', { playerId: 'alex', expectedRebuyCount: 1 }), /диапазон/)
  eliminate(send, 'dima')
  send('stage.finish')
  const winnerPrize = Number((BigInt(pool) * 333n) / 1_000n + 1n)
  assert.deepEqual(game.prizes, { alex: winnerPrize, dima: pool - winnerPrize })
  assert.equal(settlement(game).balance, 0)
  assert.deepEqual(
    percentagePrizes(pool, [
      ['alex', 33.3],
      ['dima', 66.7],
    ]),
    game.prizes,
  )
})

test('правила завершённого этапа зафиксированы, будущий этап применяет новую цену и стек', () => {
  const sources = rules()
  sources.stages[0].price = 0
  const { game, send } = evening(sources)
  send('stage.start')
  eliminate(send, 'petr', 'ivan', 'alex')
  send('stage.finish')
  const revised = structuredClone(game.rules)
  revised.stages[1].price = 400
  revised.stages[1].stack = 30_000
  send('rules.edit', { rules: revised })
  revised.stages[0].price = 100
  assert.throws(() => send('rules.edit', { rules: revised }), /завершённого этапа/)
  assert.equal(bank(game), 0)
  assert.equal(place(game, 'dima', 0), 1)
  send('stage.bonus', { bonus: { petr: 500 } })
  send('stage.start')
  assert.equal(bank(game), 1_600)
  assert.equal(game.rounds[1].actions.find((action) => action.playerId === 'petr')?.chips, 30_500)
  assert.equal(place(game, 'petr'), null)
  assert.equal(place(game, 'petr', 0), 4)
  assert.equal(sources.stages[1].price, 500)
})

test('порядок двух вылетов определяет их места, повтор вылета оставляет состояние прежним', () => {
  for (const [first, second] of [
    ['petr', 'ivan'],
    ['ivan', 'petr'],
  ]) {
    const { game, send } = evening()
    send('stage.start')
    eliminate(send, first, second)
    assert.equal(place(game, first), 4)
    assert.equal(place(game, second), 3)
    const previous = structuredClone(game)
    assert.throws(() => eliminate(send, first), /уже выбыл/)
    assert.deepEqual(game, previous)
  }
})
