import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { bank } from '../src/domain/game.ts'
import { pokerServer } from '../src/server/server.ts'
import { Table } from '../src/server/table.ts'
import { Store } from '../src/server/storage/store.ts'
import type { Message } from '../src/shared/wire.ts'
import type { Rules } from '../src/shared/types.ts'

type MessageOf<T extends Message['type']> = Message & { type: T }

class Peer {
  private socket: WebSocket
  private inbox: Message[] = []
  private wake: (() => void) | undefined

  constructor(url: string) {
    const origin = new URL(url).origin
    this.socket = new WebSocket(origin.replace(/^http:/, 'ws:') + '/socket', { origin })
    this.socket.on('message', (raw) => {
      this.inbox.push(JSON.parse(raw.toString()) as Message)
      this.wake?.()
    })
    this.socket.on('close', () => this.wake?.())
  }

  async connect(hello: Record<string, unknown>) {
    await once(this.socket, 'open')
    this.send({ type: 'hello', ...hello })
  }

  send(data: Record<string, unknown>): void {
    this.socket.send(JSON.stringify(data))
  }

  close(): void {
    this.socket.terminate()
  }

  async wait<T extends Message['type']>(
    type: T,
    filter?: (message: MessageOf<T>) => boolean,
  ): Promise<MessageOf<T>> {
    const read = () => {
      const index = this.inbox.findIndex(
        (message) => message.type === type && (!filter || filter(message as MessageOf<T>)),
      )
      if (index >= 0) return this.inbox.splice(index, 1)[0] as MessageOf<T>
    }
    const found = read()
    if (found) return found
    if (this.wake) throw new Error('Already waiting for a message from this socket')
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.wake = undefined
        reject(new Error(`Timed out waiting for ${type}. Received: ${JSON.stringify(this.inbox)}`))
      }, 4000)
      this.wake = () => {
        const match = read()
        if (!match && this.socket.readyState !== WebSocket.CLOSED) return
        clearTimeout(timeout)
        this.wake = undefined
        if (match) resolve(match)
        else reject(new Error(`Connection closed while waiting for ${type}`))
      }
      this.wake()
    })
  }
}

const host = '127.0.0.1'
const gameId = 'game-one'
const stageId = 'stage-one'
const rules: Rules = {
  schemaVersion: 1,
  name: 'Пятница',
  shares: [100],
  awardTypes: [{ id: 'bounty', name: 'Баунти', amount: 100 }],
  stages: [
    {
      id: stageId,
      title: 'Турнир',
      stack: 10000,
      price: 500,
      rebuys: true,
      rebuy: 300,
      chips: 5000,
      until: 1,
      levels: [{ id: 'level-one', min: 10, sb: 25, bb: 50, rest: false }],
    },
  ],
}
const players = [
  { id: 'alice', name: 'Алиса' },
  { id: 'bob', name: 'Борис' },
]

function launch(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'poker-ss-server-'))
  writeFileSync(join(folder, 'index.html'), '<title>Poker SS test</title>')
  let listener: Awaited<ReturnType<typeof pokerServer>> | undefined
  function stop() {
    const current = listener
    listener = undefined
    current?.close()
  }
  t.after(() => {
    try {
      stop()
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
  return {
    stop,
    async start() {
      listener = await pokerServer({
        port: 0,
        dbPath: join(folder, 'poker.sqlite'),
        webRoot: folder,
        addresses: [host],
      })
      return listener
    },
  }
}

async function startGame(peer: Peer) {
  peer.send({ type: 'game.create', commandId: 'create', gameId, expectedRevision: 0, payload: { rules, players } })
  const created = await peer.wait('applied', (result) => result.commandId === 'create')
  peer.send({
    type: 'stage.start',
    commandId: 'start',
    gameId,
    expectedRevision: created.revision,
    payload: { bonus: {} },
  })
  const started = await peer.wait('applied', (result) => result.commandId === 'start')
  return started.revision
}

function control(peer: Peer, type: string, commandId: string, payload: Record<string, unknown> = {}) {
  peer.send({ type, commandId, payload })
  return peer.wait('confirmed', (reply) => reply.commandId === commandId)
}

test('после перезапуска активная игра связана только со своей записью в «Моих играх»', async (t) => {
  const lifecycle = launch(t)
  const owner = new Peer((await lifecycle.start()).url)
  await owner.connect({ role: 'host' })
  for (const id of ['first', 'second']) await control(owner, 'template.save', id, { id, rules })
  const create = { type: 'game.create', gameId, expectedRevision: 0, commandId: 'launch' }
  const payload = { sourceId: 'second', players, rules }
  owner.send({ ...create, payload: { ...payload, rules: { ...rules, name: 'Устаревшие правила' } } })
  await owner.wait('rejected', (m) => m.commandId === 'launch')
  owner.send({ ...create, payload })
  await owner.wait('applied')
  lifecycle.stop()
  const host = new Peer((await lifecycle.start()).url)
  await host.connect({ role: 'host' })
  const { game } = await host.wait('snapshot')
  assert.equal(game?.sourceId, 'second')
  for (const type of ['template.delete', 'template.save']) {
    host.send({ type, commandId: 'blocked', payload: { id: 'second', rules } })
    await host.wait('rejected', (m) => m.commandId === 'blocked')
  }
  const updated = { ...rules, name: 'Суббота' }
  host.send({
    type: 'draft.edit', commandId: 'edit', gameId, expectedRevision: game?.revision,
    payload: { rules: updated, players, bonus: {}, saveForFuture: true },
  })
  await host.wait('applied')
  const saved = await host.wait('snapshot', (m) => m.game?.rules.name === updated.name)
  assert.deepEqual(saved.templates?.find((item) => item.id === 'first')?.rules, rules)
  assert.deepEqual(saved.templates?.find((item) => item.id === 'second')?.rules, updated)
})

test(
  'host ownership transfer and read-only TV, including TV results on request',
  { timeout: 15_000 },
  async (t) => {
    const lifecycle = launch(t)
    const service = await lifecycle.start()
    const owner = new Peer(service.url)
    await owner.connect({ role: 'host' })
    assert.equal((await owner.wait('snapshot')).owner, true)
    const second = new Peer(service.url)
    await second.connect({ role: 'host' })
    assert.equal((await second.wait('snapshot')).owner, false)
    const tv = new Peer(service.url)
    await tv.connect({ role: 'tv' })
    const waiting = await tv.wait('snapshot')
    assert.equal(waiting.board?.status, 'waiting')
    assert.equal(waiting.game, null)
    assert.equal(waiting.history, undefined)
    assert.equal((await fetch(service.url + '/tv')).status, 200)

    second.send({ type: 'settings', commandId: 'blocked-settings', payload: { sound: false, volume: 74 } })
    await second.wait('rejected', (reply) => reply.commandId === 'blocked-settings')
    await control(second, 'host.focus', 'focus')
    await owner.wait('focus')
    await control(second, 'host.take', 'take')
    assert.equal((await owner.wait('snapshot', (snapshot) => snapshot.owner === false)).owner, false)
    assert.equal((await second.wait('snapshot', (snapshot) => snapshot.owner === true)).owner, true)
    owner.send({ type: 'settings', commandId: 'revoked-settings', payload: { sound: false, volume: 74 } })
    await owner.wait('rejected', (reply) => reply.commandId === 'revoked-settings')

    const revision = await startGame(second)
    const playing = await tv.wait('snapshot', (snapshot) => snapshot.board?.status === 'playing')
    assert.equal(playing.board?.level?.sb, 25)
    assert.equal(playing.board?.clock?.running, true)
    assert.equal(playing.game, null)
    tv.send({
      type: 'timer.pause',
      commandId: 'tv-pause',
      gameId,
      stageId,
      expectedRevision: revision,
      payload: {},
    })
    await tv.wait('rejected', (reply) => reply.commandId === 'tv-pause')

    second.send({
      type: 'player.out',
      commandId: 'out',
      gameId,
      stageId,
      expectedRevision: revision,
      payload: { playerId: 'bob' },
    })
    const out = await second.wait('applied', (reply) => reply.commandId === 'out')
    second.send({
      type: 'stage.finish',
      commandId: 'finish',
      gameId,
      stageId,
      expectedRevision: out.revision,
      payload: {},
    })
    const finished = await second.wait('applied', (reply) => reply.commandId === 'finish')
    await tv.wait('snapshot', (snapshot) => snapshot.board?.status === 'settlement')
    second.send({
      type: 'tv.show',
      commandId: 'show-results',
      gameId,
      expectedRevision: finished.revision,
      payload: { id: gameId },
    })
    await second.wait('confirmed', (reply) => reply.commandId === 'show-results')
    const results = await tv.wait('snapshot', (snapshot) => snapshot.board?.status === 'results')
    assert.deepEqual(results.board?.results, [
      { name: 'Алиса', place: 1, payout: 1000 },
      { name: 'Борис', place: 2, payout: 0 },
    ])
  },
)

async function invite(peer: Peer): Promise<URL> {
  await control(peer, 'remote.invite', 'invite', { ip: host })
  const invitation = await peer.wait('snapshot', (snapshot) => Boolean(snapshot.link))
  return new URL(invitation.link!)
}

test('замена пульта требует подтверждения, одновременные пауза и ребай не теряются', async (t) => {
  const service = await launch(t).start()
  const organizer = new Peer(service.url)
  await organizer.connect({ role: 'host' })
  await organizer.wait('snapshot', (snapshot) => !!snapshot.owner)
  const revision = await startGame(organizer)
  async function phone() {
    const url = await invite(organizer)
    const device = new Peer(url.origin)
    await device.connect({ key: new URLSearchParams(url.hash.slice(1)).get('key') })
    return device
  }
  const first = await phone()
  await first.wait('paired')
  const attempt = await phone()
  await attempt.wait('pending')
  await control(organizer, 'remote.decline', 'decline')
  await attempt.wait('revoked')
  const common = { gameId, stageId, expectedRevision: revision }
  first.send({
    ...common,
    type: 'rebuy.add',
    commandId: 'money',
    payload: { playerId: 'alice', expectedRebuyCount: 0 },
  })
  organizer.send({ ...common, type: 'timer.pause', commandId: 'pause', payload: { intervalId: 'level-one' } })
  await first.wait('applied', (r) => r.commandId === 'money')
  await organizer.wait('applied', (r) => r.commandId === 'pause')
  const final = await organizer.wait('snapshot', (s) => s.game?.revision === revision + 2)
  assert.equal(final.game?.clock?.running, false)
  assert.equal(bank(final.game!), 1300)
  const replacement = await phone()
  await replacement.wait('pending')
  await control(organizer, 'remote.replace', 'replace')
  await first.wait('revoked')
  await replacement.wait('paired')
  const restored = await replacement.wait('snapshot', (s) => !!s.game)
  assert.equal(restored.game?.clock?.running, false)
  assert.equal(bank(restored.game!), 1300)
  await control(organizer, 'remote.disconnect', 'disconnect')
  await organizer.wait('snapshot', (s) => !s.paired && s.game?.revision === revision + 2 && !s.link)
})

test('один сигнал за 10 секунд, бесшумный переход и пауза после сбоя', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const table = new Table(db)
  const levels = [...rules.stages[0].levels, { id: 'next', min: 1, sb: 50, bb: 100, rest: false }]
  const plan = { ...rules, stages: [{ ...rules.stages[0], levels }] }
  const now = Date.now()
  table.execute(
    { type: 'game.create', gameId, commandId: 'create', expectedRevision: 0, payload: { rules: plan, players } },
    now,
  )
  table.execute({ type: 'stage.start', gameId, commandId: 'start', expectedRevision: 1, payload: {} }, now)
  assert.equal(table.advance(now + 589_999), undefined)
  assert.equal(table.advance(now + 590_103), 'warn')
  assert.equal(table.advance(now + 591_000), undefined)
  table.execute(
    { type: 'timer.adjust', gameId, stageId, commandId: 'add', expectedRevision: 2, payload: { minutes: 1 } },
    now + 591_000,
  )
  assert.equal(table.advance(now + 650_100), undefined)
  assert.equal(table.advance(now + 660_150), 'changed')
  assert.equal(table.game?.clock?.remainingMs, 59_850)
  assert.equal(table.advance(now + 710_000), 'warn')
  assert.equal(table.advance(now + 711_200), undefined)
  const recovered = new Table(db)
  assert.equal(recovered.game?.clock?.remainingMs, 8_800)
  assert.equal(recovered.game?.clock?.running, false)
  assert.equal(recovered.advance(now + 800_000), undefined)
})

test(
  'one-use phone link, limited remote actions, exactly-once buy and paused restart recovery',
  { timeout: 15_000 },
  async (t) => {
    const lifecycle = launch(t)
    const service = await lifecycle.start()
    const organizer = new Peer(service.url)
    await organizer.connect({ role: 'host' })
    await organizer.wait('snapshot', (snapshot) => snapshot.owner === true)
    const revision = await startGame(organizer)

    const link = await invite(organizer)
    assert.equal(link.pathname, '/remote')
    const invitation = new URLSearchParams(link.hash.slice(1)).get('key')
    assert.ok(invitation)
    assert.equal(link.search, '')
    assert.equal((await fetch(link)).status, 200)
    assert.equal((await fetch(link.origin + '/')).status, 404)
    const phone = new Peer(link.origin)
    await phone.connect({ key: invitation })
    const { token } = await phone.wait('paired')
    assert.ok(token)
    const remoteGame = (await phone.wait('snapshot', (snapshot) => snapshot.game?.phase === 'playing')).game
    assert.ok(remoteGame)
    assert.deepEqual(remoteGame.rules.shares, [])
    assert.equal(remoteGame.rules.awardTypes, undefined)
    const duplicatePhone = new Peer(link.origin)
    await duplicatePhone.connect({ key: invitation })
    await duplicatePhone.wait('revoked')
    for (const type of [
      'host.take',
      'settings',
      'template.save',
      'backup.export',
      'game.delete',
      'stage.start',
      'stage.finish',
      'stage.bonus',
      'stage.awards',
      'rules.edit',
      'tv.show',
      'remote.invite',
    ]) {
      phone.send({ type, commandId: 'forbidden', gameId, stageId, expectedRevision: revision, payload: {} })
      const rejected = await phone.wait('rejected', (reply) => reply.commandId === 'forbidden')
      assert.match(rejected.message, /компьютере/, type)
    }

    const rebuy = {
      type: 'rebuy.add',
      commandId: 'buy-on-phone',
      gameId,
      stageId,
      expectedRevision: revision,
      payload: { playerId: 'alice', expectedRebuyCount: 0 },
    }
    phone.send(rebuy)
    const first = await phone.wait('applied', (result) => result.commandId === rebuy.commandId)
    assert.equal(first.result.amountRub, 300)
    phone.close()
    const reconnected = new Peer(link.origin)
    await reconnected.connect({ token })
    assert.equal((await reconnected.wait('snapshot')).game?.revision, first.revision)
    reconnected.send(rebuy)
    assert.deepEqual(await reconnected.wait('applied', (result) => result.commandId === rebuy.commandId), first)
    reconnected.send({ type: 'command.status', commandId: 'lookup', gameId, payload: { id: rebuy.commandId } })
    assert.deepEqual(await reconnected.wait('applied', (result) => result.commandId === rebuy.commandId), first)

    const before = await organizer.wait('snapshot', (snapshot) => snapshot.game?.revision === first.revision)
    assert.ok(before.game?.clock?.running)
    assert.equal(bank(before.game), 1300)
    lifecycle.stop()
    const restarted = await lifecycle.start()
    const restoredHost = new Peer(restarted.url)
    await restoredHost.connect({ role: 'host' })
    const restored = await restoredHost.wait('snapshot', (snapshot) => snapshot.owner === true)
    assert.equal(restored.restored, true)
    assert.ok(restored.game?.clock)
    assert.equal(restored.game.clock.running, false)
    assert.ok(restored.game.clock.remainingMs > 0)
    assert.ok(restored.game.clock.remainingMs <= before.game.clock.remainingMs)
    assert.equal(restored.game.revision, first.revision + 1)
    assert.equal(bank(restored.game), 1300)
    assert.equal(restored.paired, false)
    restoredHost.send({
      type: 'command.status',
      commandId: 'lookup-after-restart',
      gameId,
      payload: { id: rebuy.commandId },
    })
    assert.deepEqual(await restoredHost.wait('applied', (result) => result.commandId === rebuy.commandId), first)
  },
)

test('saves next-stage bonuses without placing any buys before the next start', { timeout: 15_000 }, async (t) => {
  const lifecycle = launch(t)
  const service = await lifecycle.start()
  const organizer = new Peer(service.url)
  await organizer.connect({ role: 'host' })
  await organizer.wait('snapshot')
  const secondStage = { ...rules.stages[0], id: 'stage-two', title: 'Финал', stack: 20_000 }
  organizer.send({
    type: 'game.create',
    commandId: 'create-multistage',
    gameId,
    expectedRevision: 0,
    payload: { rules: { ...rules, stages: [...rules.stages, secondStage] }, players },
  })
  const created = await organizer.wait('applied', (result) => result.commandId === 'create-multistage')
  organizer.send({
    type: 'stage.start',
    commandId: 'start-first',
    gameId,
    expectedRevision: created.revision,
    payload: { bonus: {} },
  })
  const started = await organizer.wait('applied', (reply) => reply.commandId === 'start-first')
  organizer.send({
    type: 'stage.finish',
    commandId: 'finish-first',
    gameId,
    stageId,
    expectedRevision: started.revision,
    payload: {},
  })
  const finished = await organizer.wait('applied', (reply) => reply.commandId === 'finish-first')
  organizer.send({
    type: 'stage.bonus',
    commandId: 'save-bonus',
    gameId,
    stageId,
    expectedRevision: finished.revision,
    payload: { bonus: { alice: 5000 } },
  })
  const saved = await organizer.wait('applied', (reply) => reply.commandId === 'save-bonus')
  const prepared = (await organizer.wait('snapshot', (snapshot) => snapshot.game?.revision === saved.revision))
    .game
  assert.ok(prepared)
  assert.equal(prepared.phase, 'between_stages')
  assert.deepEqual(prepared.bonus, { alice: 5000 })
  assert.equal(bank(prepared), 1000)
  assert.equal(prepared.rounds.length, 1)
  const awards = [{ id: 'a', playerId: 'bob', typeId: 'bounty', count: 2, name: 'Баунти', amount: 200 }]
  organizer.send({
    type: 'stage.awards',
    commandId: 'save-awards',
    gameId,
    stageId,
    expectedRevision: saved.revision,
    payload: { awards },
  })
  await organizer.wait('applied', (reply) => reply.commandId === 'save-awards')

  lifecycle.stop()
  const restarted = await lifecycle.start()
  const newHost = new Peer(restarted.url)
  await newHost.connect({ role: 'host' })
  const restored = (await newHost.wait('snapshot')).game
  assert.ok(restored)
  assert.deepEqual(restored.bonus, { alice: 5000 })
  assert.deepEqual(restored.awards, awards)
  newHost.send({
    type: 'stage.start',
    commandId: 'start-second',
    gameId,
    stageId,
    expectedRevision: restored.revision,
    payload: {},
  })
  const next = await newHost.wait('applied', (reply) => reply.commandId === 'start-second')
  const playing = (await newHost.wait('snapshot', (snapshot) => snapshot.game?.revision === next.revision)).game
  assert.ok(playing)
  assert.equal(bank(playing), 2000)
  assert.deepEqual(playing.awards, awards)
  assert.equal(playing.rounds[1].actions.find((action) => action.playerId === 'alice')?.chips, 25_000)
})
