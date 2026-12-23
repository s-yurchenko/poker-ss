import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Store } from '../src/server/storage/store.ts'
import type { Command, Game, Rules } from '../src/shared/types.ts'

const rules: Rules = {
  schemaVersion: 1,
  name: 'Пятничный покер',
  shares: [100],
  stages: [
    {
      id: 'stage',
      title: 'Турнир',
      stack: 1000,
      price: 500,
      rebuys: true,
      rebuy: 300,
      chips: 500,
      until: 1,
      levels: [{ id: 'level', min: 10, sb: 25, bb: 50, rest: false }],
    },
  ],
}

function draft(id = 'evening'): Game {
  return {
    id,
    schemaVersion: 1,
    title: rules.name,
    phase: 'draft',
    revision: 0,
    rules,
    players: [{ id: 'player', name: 'Анна' }],
    rounds: [],
    clock: null,
    bonus: {},
    awards: [],
    prizes: {},
    manual: false,
    createdAt: 1,
    startedAt: null,
    endedAt: null,
    completedAt: null,
  }
}

function command(commandId: string, gameId = 'evening'): Command {
  return { gameId, commandId, expectedRevision: 0, type: 'test', payload: {} }
}

function create(store: Store, id = 'evening') {
  return store.execute(command('create', id), () => ({ game: draft(id), result: {} }))
}

test('loads empty data, persists settings and templates, and allows one unfinished game', () => {
  const store = new Store(':memory:')
  try {
    assert.equal(store.active(), null)
    assert.deepEqual(store.history(), [])
    assert.deepEqual(store.settings(), { sound: true, volume: 100 })
    store.setSettings({ sound: false, volume: 25 })
    assert.deepEqual(store.settings(), { sound: false, volume: 25 })
    store.saveTemplate({ id: 'template', rules })
    assert.deepEqual(store.templates(), [{ id: 'template', rules }])
    store.saveTemplate({ id: 'template', rules: { ...rules, name: 'Другой вечер' } })
    assert.equal(store.templates()[0].rules.name, 'Другой вечер')
    store.deleteTemplate('template')
    assert.deepEqual(store.templates(), [])
    assert.equal(create(store).revision, 1)
    assert.throws(() => create(store, 'second'), /UNIQUE/)
    assert.equal(store.receipt('second', 'create'), null)
    store.deleteGame('evening')
    assert.equal(store.receipt('evening', 'create'), null)
    assert.equal(create(store, 'second').revision, 1)
  } finally {
    store.close()
  }
})

test('replays canonical command receipts and rolls back state if a receipt cannot be written', () => {
  const store = new Store(':memory:')
  try {
    create(store)
    const rename = { ...command('rename'), payload: { title: 'Игра', extra: { a: 1, b: 2 } } }
    const result = store.execute(rename, (current) => ({
      game: { ...current!, title: 'Игра' },
      result: { title: 'Игра' },
    }))
    assert.equal(result.revision, 2)
    assert.deepEqual(
      store.execute({ ...rename, payload: { extra: { b: 2, a: 1 }, title: 'Игра' } }, () =>
        assert.fail('A repeated command must not be executed'),
      ),
      result,
    )
    assert.throws(() => store.execute({ ...rename, payload: {} }, () => assert.fail()), /идентификатор/)
    assert.throws(
      () =>
        store.execute(command(''), (current) => ({
          game: { ...current!, title: 'Ошибка' },
          result: {},
        })),
      /CHECK/,
    )
    assert.deepEqual(store.receipt('evening', 'rename'), result)
    assert.equal(store.active()?.title, 'Игра')
    assert.equal(store.active()?.revision, 2)
  } finally {
    store.close()
  }
})

test('recovers the latest persisted remaining time paused, ignoring a stale checkpoint', () => {
  const folder = mkdtempSync(join(tmpdir(), 'poker-ss-test-'))
  const path = join(folder, 'data.sqlite')
  let store = new Store(path)
  try {
    create(store)
    store.execute(command('start'), (current) => ({
      game: {
        ...current!,
        phase: 'playing',
        startedAt: 10,
        clock: { index: 0, remainingMs: 150_000, running: true, savedAt: 10, warned: false },
      },
      result: {},
    }))
    const game = store.active()!
    const point = { ...game.clock!, savedAt: 20, remainingMs: 149_990 }
    store.checkpoint({ ...game, title: 'Не сохраняется', clock: point })
    store.checkpoint({ ...game, revision: 1, clock: { ...point, savedAt: 30, remainingMs: 1 } })
    assert.equal(store.active()?.revision, 2)
    assert.equal(store.active()?.title, rules.name)
    assert.throws(() => store.deleteGame('evening'), /Удалить/)
    store.close()
    store = new Store(path)
    store.recover(1_000_000)
    assert.deepEqual(store.active()?.clock, { ...point, savedAt: 1_000_000, running: false })
    assert.equal(store.active()?.revision, 3)
    store.recover(1_001_000)
    assert.equal(store.active()?.revision, 3)
  } finally {
    store.close()
    rmSync(folder, { recursive: true, force: true })
  }
})

test('exports templates and completed games, restores once and rejects inconsistent imports atomically', () => {
  const source = new Store(':memory:')
  const target = new Store(':memory:')
  try {
    source.saveTemplate({ id: 'template', rules })
    create(source)
    const done = source.execute(command('finish'), (current) => ({
      game: {
        ...current!,
        phase: 'completed',
        startedAt: 2,
        endedAt: 3,
        completedAt: 4,
        rounds: [
          {
            stageId: 'stage',
            bonus: {},
            actions: [{ id: 'buy', type: 'buy', playerId: 'player', amount: 500, chips: 1000, at: 2 }],
          },
        ],
        prizes: { player: 500 },
      },
      result: {},
    }))
    create(source, 'still-active')
    source.setSettings({ sound: false, volume: 50 })
    assert.deepEqual(
      source.execute(command('finish'), () => assert.fail()),
      done,
    )

    const backup = source.exportData() as {
      templates: { id: string; rules: Rules }[]
      games: { game: Game; initialRules: Rules }[]
    }
    const invalid = structuredClone(backup)
    invalid.games[0].game.prizes.player++
    assert.throws(() => target.importData(invalid), /банком/)
    assert.deepEqual(target.templates(), [])

    target.importData(backup)
    target.importData(backup)
    assert.deepEqual(target.history(), source.history())
    assert.equal(target.active(), null)
    assert.equal(target.receipt('evening', 'finish'), null)
    assert.equal(target.settings().sound, true)
    const conflict = structuredClone(backup)
    conflict.templates.unshift({ id: 'new-template', rules })
    conflict.games[0].game.title = 'Другая запись'
    assert.throws(() => target.importData(conflict), /идентификатор/)
    assert.deepEqual(target.templates(), [{ id: 'template', rules }])
    target.deleteGame('evening')
    assert.deepEqual(target.history(), [])
  } finally {
    source.close()
    target.close()
  }
})

function percentageBackup() {
  const matchRules = { ...rules, shares: [60, 40] }
  const game: Game = {
    ...draft(),
    rules: matchRules,
    phase: 'completed',
    startedAt: 2,
    endedAt: 10,
    completedAt: 12,
    players: [
      { id: 'alice', name: 'Алиса' },
      { id: 'bob', name: 'Борис' },
      { id: 'dina', name: 'Дина' },
    ],
    rounds: [
      {
        stageId: 'stage',
        bonus: {},
        actions: [
          { id: 'buy-alice', type: 'buy', playerId: 'alice', amount: 500, chips: 1000, at: 2 },
          { id: 'buy-bob', type: 'buy', playerId: 'bob', amount: 500, chips: 1000, at: 2 },
          { id: 'buy-dina', type: 'buy', playerId: 'dina', amount: 500, chips: 1000, at: 2 },
          { id: 'out-dina', type: 'out', playerId: 'dina', amount: 0, chips: 0, at: 3 },
          { id: 'undo-dina', type: 'undo', playerId: 'dina', amount: 0, chips: 0, at: 4, targetId: 'out-dina' },
          { id: 'out-dina-again', type: 'out', playerId: 'dina', amount: 0, chips: 0, at: 5 },
          { id: 'out-alice', type: 'out', playerId: 'alice', amount: 0, chips: 0, at: 6 },
        ],
      },
    ],
    awards: [{ id: 'bounty', playerId: 'dina', name: 'Баунти', amount: 499 }],
    prizes: { alice: 500, bob: 501 },
    percentages: { alice: 50, bob: 50 },
    manual: true,
  }
  return { format: 'poker-ss', formatVersion: 1, templates: [], games: [{ game, initialRules: matchRules }] }
}

test('validates restored percentages with the same rounding and place order as live settlement', () => {
  const store = new Store(':memory:')
  try {
    const incomplete = percentageBackup()
    incomplete.games[0].game.percentages = { alice: 45, bob: 50 }
    assert.throws(() => store.importData(incomplete), /100%/)
    const reversedRounding = percentageBackup()
    reversedRounding.games[0].game.prizes = { alice: 501, bob: 500 }
    assert.throws(() => store.importData(reversedRounding), /соответствуют указанным долям/)
    const participantWithoutPrize = percentageBackup()
    participantWithoutPrize.games[0].game.percentages = { alice: 50, dina: 50 }
    assert.throws(() => store.importData(participantWithoutPrize), /получателями/)
    assert.deepEqual(store.history(), [])

    const valid = percentageBackup()
    store.importData(valid)
    assert.deepEqual(store.history()[0].prizes, { alice: 500, bob: 501 })
  } finally {
    store.close()
  }
})

test('restores a valid return and later elimination, rejects duplicate or impossible eliminations', () => {
  const store = new Store(':memory:')
  try {
    const duplicate = percentageBackup()
    duplicate.games[0].game.rounds[0].actions.splice(4, 1)
    assert.throws(() => store.importData(duplicate), /после вылета/)
    const afterWinner = percentageBackup()
    afterWinner.games[0].game.rounds[0].actions.push({
      id: 'out-bob',
      type: 'out',
      playerId: 'bob',
      amount: 0,
      chips: 0,
      at: 7,
    })
    assert.throws(() => store.importData(afterWinner), /определения победителя/)
    const beforeBuys = percentageBackup()
    const actions = beforeBuys.games[0].game.rounds[0].actions
    actions.unshift({ ...actions.splice(3, 1)[0], at: 2 })
    assert.throws(() => store.importData(beforeBuys), /до первоначальных баев/)
    const backwards = percentageBackup()
    backwards.games[0].game.rounds[0].actions[6].at = 4
    assert.throws(() => store.importData(backwards), /порядок времени/)
    assert.deepEqual(store.history(), [])
    store.importData(percentageBackup())
    assert.equal(store.history()[0].rounds[0].actions.length, 7)
  } finally {
    store.close()
  }
})

test('allows an old rebuy to be cancelled after the final stage', () => {
  const store = new Store(':memory:')
  try {
    const backup = percentageBackup()
    const { game } = backup.games[0]
    game.rules = { ...game.rules, stages: [...game.rules.stages, { ...game.rules.stages[0], id: 'final' }] }
    const first = game.rounds[0]
    game.rounds.push({
      stageId: 'final',
      bonus: {},
      actions: first.actions.map((action) => ({
        ...action,
        id: `final-${action.id}`,
        at: action.at + 6,
        ...(action.targetId ? { targetId: `final-${action.targetId}` } : {}),
      })),
    })
    first.actions.splice(3, 0, {
      id: 'rebuy',
      type: 'rebuy',
      playerId: 'bob',
      amount: 300,
      chips: 500,
      at: 2,
    })
    first.actions.push({
      id: 'cancel-rebuy',
      type: 'undo',
      playerId: 'bob',
      targetId: 'rebuy',
      amount: 0,
      chips: 0,
      at: 21,
    })
    game.endedAt = 20
    game.completedAt = 22
    game.prizes = { alice: 1250, bob: 1251 }
    store.importData(backup)
    assert.equal(store.history()[0].rounds[0].actions.at(-1)?.targetId, 'rebuy')
  } finally {
    store.close()
  }
})
