import { randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { WebSocket } from 'ws'
import type { Message, Role, Snapshot } from '../shared/wire.ts'
import type { Command, Settings, Template } from '../shared/types.ts'
import { Store } from './storage/store.ts'
import { boardView, nowMs, Table } from './table.ts'
import { listen } from './http.ts'
import { fullyDistributed, settlement } from '../domain/game.ts'
import { record, requireThat } from '../domain/validation.ts'

const key = () => randomBytes(24).toString('base64url')
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value)
const remoteActions = new Set([
  'timer.pause',
  'timer.resume',
  'timer.adjust',
  'timer.jump',
  'timer.undo',
  'rebuy.add',
  'player.out',
  'action.undo',
])
function interfaces() {
  const local = /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/
  return Object.values(networkInterfaces()).flatMap(
    (entries) =>
      entries?.filter((i) => i.family === 'IPv4' && !i.internal && local.test(i.address)).map((i) => i.address) ??
      [],
  )
}
type Listener = Awaited<ReturnType<typeof listen>>
type Options = { port: number; webRoot: string; dbPath: string; addresses?: string[] }

export async function pokerServer(options: Options) {
  const clients = new Map<WebSocket, Role>()
  const local = await listen('127.0.0.1', options.port, options.webRoot, false, (s) => connect(s, false))
  let db: Store
  let table: Table
  try {
    db = new Store(options.dbPath)
    table = new Table(db)
  } catch (e) {
    local.close()
    throw e
  }

  let addresses = options.addresses ?? interfaces()
  let completed = false
  let owner: WebSocket | undefined, remote: WebSocket | undefined, candidate: WebSocket | undefined
  let lan: Listener | undefined,
    invitation = '',
    token = '',
    lanOpening = false,
    closed = false
  let timerFailure = false
  const send = (s: WebSocket | undefined, msg: Message) => {
    if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify(msg))
  }
  function snapshot(s: WebSocket) {
    const role = clients.get(s)
    if (!role) return
    const base: Snapshot = { type: 'snapshot', now: nowMs(), game: null }
    if (role === 'tv') {
      send(s, { ...base, board: boardView(table.game, table.shown) })
    } else if (role === 'remote') {
      if (s !== remote) return
      const g = table.game
      base.phase = g?.phase ?? (completed ? 'completed' : undefined)
      if (g?.phase === 'playing') {
        // Limit the phone to this evening and the current stage's rules.
        const stages = g.rules.stages.map((stage, i) =>
          i === g.rounds.length - 1 ? stage : { ...stage, levels: [] },
        )
        const rules = { ...g.rules, stages, shares: [], awardTypes: undefined }
        base.game = { ...g, sourceId: undefined, rules, awards: [], prizes: {} }
      }
      send(s, base)
    } else {
      send(s, {
        ...base,
        game: table.game,
        owner: s === owner,
        templates: db.templates(),
        history: db.history(),
        shownId: table.shown?.id,
        settings: db.settings(),
        addresses,
        link: s === owner && lan && invitation ? lan.url + '/remote#key=' + invitation : undefined,
        paired: !!token,
        replacement: !!candidate,
        showing: !!table.shown,
        restored: table.restored,
        version: process.env.POKER_VERSION || '1.0.0',
      })
    }
  }
  function publish() {
    for (const s of clients.keys()) snapshot(s)
  }
  function revoke(s?: WebSocket) {
    if (!s) return
    clients.delete(s)
    send(s, { type: 'revoked' })
    s.close(4003, 'Disconnected')
  }
  function pair(s: WebSocket) {
    revoke(remote)
    token = key()
    remote = s
    candidate = undefined
    clients.set(s, 'remote')
    send(s, { type: 'paired', token })
    publish()
  }
  function handshake(s: WebSocket, lanOnly: boolean, m: Record<string, unknown>) {
    if (lanOnly) {
      if (token && m.token === token && !(invitation && m.key === invitation)) {
        if (remote !== s) revoke(remote)
        remote = s
        clients.set(s, 'remote')
        publish()
      } else if (invitation && m.key === invitation) {
        invitation = ''
        if (token) {
          revoke(candidate)
          candidate = s
          send(s, { type: 'pending' })
          publish()
        } else pair(s)
      } else revoke(s)
      return
    }
    const role = m.role === 'tv' ? 'tv' : 'host'
    clients.set(s, role)
    if (role === 'host' && !owner) owner = s
    publish()
  }
  function advance(force = false) {
    const result = table.advance(nowMs(), force)
    if (result === 'changed' || timerFailure) publish()
    if (result === 'warn' && db.settings().sound) send(owner, { type: 'warn' })
    timerFailure = false
  }

  async function handle(s: WebSocket, m: Record<string, unknown>) {
    const role = clients.get(s)
    const { type, commandId: cid, payload } = m
    requireThat(typeof type === 'string' && id(cid) && record(payload), 'Некорректная команда')
    const confirm = () => send(s, { type: 'confirmed', commandId: cid })
    if (role === 'host' && type === 'host.take') {
      owner = s
      publish()
      return confirm()
    }
    if (role === 'host' && type === 'host.focus') {
      send(owner, { type: 'focus' })
      return confirm()
    }
    const phone = role === 'remote' && remote === s
    requireThat((role === 'host' && s === owner) || phone, 'Управление находится на другом экране')
    if (type === 'command.status') {
      requireThat(id(m.gameId) && id(payload.id), 'Команда не найдена')
      if (phone) requireThat(m.gameId === table.game?.id, 'Эта игра уже закрыта')
      const receipt = db.receipt(m.gameId, payload.id)
      snapshot(s)
      if (!receipt) throw Error('Действие не записано. Проверьте игру.')
      send(s, receipt)
      return
    }
    if (phone)
      requireThat(
        remoteActions.has(type) && table.game?.phase === 'playing' && m.gameId === table.game.id,
        'Это действие доступно на компьютере',
      )
    switch (type) {
      case 'network.refresh':
        addresses = options.addresses ?? interfaces()
        break
      case 'remote.invite': {
        requireThat(
          typeof payload.ip === 'string' && addresses.includes(payload.ip),
          'Выберите адрес домашней сети',
        )
        requireThat(!lanOpening, 'Подключение уже создаётся')
        if (!lan) {
          lanOpening = true
          try {
            const listening = await listen(payload.ip, 0, options.webRoot, true, (client) => connect(client, true))
            if (closed || s !== owner) {
              listening.close()
              return
            }
            lan = listening
          } finally {
            lanOpening = false
          }
        }
        invitation = key()
        break
      }
      case 'remote.replace':
        requireThat(candidate?.readyState === WebSocket.OPEN, 'Телефон отключился')
        pair(candidate)
        break
      case 'remote.decline':
        revoke(candidate)
        candidate = undefined
        break
      case 'remote.disconnect':
        revoke(remote)
        revoke(candidate)
        remote = candidate = undefined
        token = invitation = ''
        lan?.close()
        lan = undefined
        break
      case 'settings':
        db.setSettings(payload as Settings)
        break
      case 'template.save':
        requireThat(!table.game?.sourceId || table.game.sourceId !== payload.id, 'Измените правила в активной игре')
        db.saveTemplate(payload as Template)
        break
      case 'template.delete':
        requireThat(id(payload.id), 'Нет такой игры')
        requireThat(table.game?.sourceId !== payload.id, 'Сначала завершите игру или отмените подготовку')
        db.deleteTemplate(payload.id)
        break
      case 'game.delete':
        requireThat(id(payload.id), 'Нет такой игры')
        if (table.game?.id === payload.id)
          requireThat(table.game.revision === m.expectedRevision, 'Игра изменилась')
        db.deleteGame(payload.id)
        if (table.shown?.id === payload.id) table.shown = null
        table.game = db.active()
        break
      case 'backup.export':
        return send(s, { type: 'confirmed', commandId: cid, backup: db.exportData() })
      case 'backup.import':
        db.importData(payload.data)
        break
      case 'tv.show': {
        const g = table.game?.id === payload.id ? table.game : db.history().find((g) => g.id === payload.id)
        requireThat(g && (g.phase === 'completed' || g.phase === 'settlement'), 'Сначала сверьте выплаты')
        const totals = settlement(g)
        requireThat(
          totals.balance === 0 &&
            totals.available >= 0 &&
            (!totals.available || !g.percentages || fullyDistributed(g.percentages)),
          'Сначала сверьте выплаты',
        )
        requireThat(!table.game || table.game.id === g.id, 'Сейчас идёт другая игра')
        if (g.phase === 'settlement') requireThat(g.revision === m.expectedRevision, 'Расчёт изменился')
        table.shown = g
        break
      }
      case 'tv.hide':
        table.shown = null
        break
      default: {
        requireThat(id(m.gameId) && Number.isSafeInteger(m.expectedRevision), 'Неизвестная игра')
        advance()
        const cmd: Command = {
          type,
          commandId: cid,
          gameId: m.gameId,
          expectedRevision: m.expectedRevision as number,
          stageId: typeof m.stageId === 'string' ? m.stageId : undefined,
          payload,
        }
        const response = table.execute(cmd, nowMs())
        if (type === 'game.complete') completed = true
        if (type === 'game.create') completed = false
        publish()
        return send(s, response)
      }
    }
    publish()
    confirm()
  }

  function connect(s: WebSocket, lanOnly: boolean) {
    let greeted = false
    const timeout = setTimeout(() => {
      if (!greeted) s.terminate()
    }, 8000)
    const alive = () => {
      waiting.delete(s)
    }
    s.on('pong', alive)
    s.on('message', async (data) => {
      let commandId: string | undefined
      try {
        const m: unknown = JSON.parse(data.toString())
        requireThat(record(m), 'Неизвестное сообщение')
        commandId = id(m.commandId) ? m.commandId : undefined
        if (!greeted) {
          requireThat(m.type === 'hello', 'Сначала подключитесь')
          greeted = true
          clearTimeout(timeout)
          handshake(s, lanOnly, m)
        } else await handle(s, m)
      } catch (error) {
        const message =
          error instanceof Error && /[а-яё]/i.test(error.message)
            ? error.message
            : 'Команда не выполнена. Проверьте данные и доступ к хранилищу.'
        send(s, { type: 'rejected', commandId, message })
        if (!closed)
          try {
            snapshot(s)
          } catch {}
      }
    })
    s.on('close', () => {
      clearTimeout(timeout)
      waiting.delete(s)
      clients.delete(s)
      if (owner === s) owner = undefined
      if (remote === s) remote = undefined
      if (candidate === s) candidate = undefined
      if (!closed) publish()
    })
  }
  const waiting = new Set<WebSocket>()
  const heartbeat = setInterval(() => {
    for (const s of clients.keys()) {
      if (waiting.has(s)) s.terminate()
      else {
        waiting.add(s)
        s.ping()
      }
    }
  }, 5000)
  // Correct display drift after a background tab or a sleeping phone resumes.
  const synchronize = setInterval(() => {
    const clock = table.game?.clock
    if (!clock?.running) return
    const message: Message = { type: 'sync', now: nowMs(), clock }
    for (const s of clients.keys()) send(s, message)
  }, 15000)
  const scheduler = setInterval(() => {
    try {
      advance()
    } catch {
      if (!timerFailure) send(owner, { type: 'rejected', message: 'Не удалось сохранить время. Проверьте диск.' })
      timerFailure = true
    }
  }, 150)
  return {
    url: local.url,
    close() {
      closed = true
      clearInterval(scheduler)
      clearInterval(heartbeat)
      clearInterval(synchronize)
      try {
        advance(true)
      } finally {
        local.close()
        lan?.close()
        db.close()
      }
    },
  }
}
