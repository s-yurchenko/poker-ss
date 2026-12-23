import { useCallback, useEffect, useRef, useState } from 'react'
import type { Snapshot, Message, Role } from '../shared/wire.ts'
import type { Send } from '../shared/types.ts'
import { uid, rub } from './utils.ts'
import { bank } from '../domain/game.ts'

export const role: Role = location.pathname === '/remote' ? 'remote' : location.pathname === '/tv' ? 'tv' : 'host'
const socketUrl = 'ws://' + location.host + '/socket'
const invite = new URLSearchParams(location.hash.slice(1)).get('key')
if (invite) history.replaceState(null, '', location.pathname)
const remoteKey = 'poker-ss:phone'
const pendingKey = 'poker-ss:pending'
const initial: Snapshot = { type: 'snapshot', game: null, now: 0 }
const gameCommands =
  /^(game\.(create|complete)|draft\.|stage\.|rules\.|timer\.|rebuy\.|player\.|action\.|settlement\.)/
type Notice = { text: string; error?: boolean; actionId?: string }
type Operation = { finish: (ok: boolean) => void; type: string; timeout: number }
let audio: AudioContext | undefined
// With browser storage blocked, keep an in-memory copy for socket reconnects.
const memory = new Map<string, string>()
function read(key: string) {
  if (memory.has(key)) return memory.get(key)!
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}
function remember(key: string, value: string) {
  memory.set(key, value)
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch {
    /* Persisting across page reloads is unavailable in this browser. */
  }
}

function unlock() {
  if (role !== 'host' || !window.AudioContext) return
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
  } catch {
    /* The browser may not permit sound. */
  }
}
function warn(volume: number) {
  if (!audio || audio.state !== 'running') return
  const oscillator = audio.createOscillator(),
    gain = audio.createGain()
  oscillator.frequency.value = 610
  gain.gain.setValueAtTime(volume * 0.002, audio.currentTime)
  gain.gain.linearRampToValueAtTime(0, audio.currentTime + 0.45)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start()
  oscillator.stop(audio.currentTime + 0.46)
}

function saveBackup(data: object) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = href
  a.download = 'Poker-SS-' + new Date().toISOString().slice(0, 10) + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 3000)
}

function sentIds(): Record<string, string> {
  try {
    return JSON.parse(read(pendingKey) || '{}')
  } catch {
    return {}
  }
}
function track(id: string, gid?: string) {
  const ids = sentIds()
  if (gid) ids[id] = gid
  else delete ids[id]
  remember(pendingKey, Object.keys(ids).length ? JSON.stringify(ids) : '')
}

export function useRoom() {
  const [state, setState] = useState(initial)
  const [connected, setConnected] = useState(false)
  const [reason, setReason] = useState('Подключение…')
  const [notice, setNotice] = useState<Notice | null>(null)
  const current = useRef(initial)
  const socket = useRef<WebSocket | null>(null)
  const ready = useRef(false)
  const requests = useRef(new Map<string, Operation>())
  const lastBuy = useRef({ key: '', at: 0 })
  const toast = useCallback(
    (text: string, error = false, actionId?: string) => setNotice({ text, error, actionId }),
    [],
  )
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(null), notice.error || notice.actionId ? 6200 : 3200)
    return () => clearTimeout(timeout)
  }, [notice])
  useEffect(() => {
    let stopped = false,
      retry = 0,
      greeted = false,
      pairedKey = invite
    const operations = requests.current
    function fail() {
      for (const op of operations.values()) {
        clearTimeout(op.timeout)
        op.finish(false)
      }
      operations.clear()
    }
    function join() {
      if (stopped) return
      const ws = new WebSocket(socketUrl)
      socket.current = ws
      greeted = false
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            type: 'hello',
            role,
            key: pairedKey,
            token: role === 'remote' ? read(remoteKey) : null,
          }),
        )
      ws.onmessage = (e) => {
        if (stopped || socket.current !== ws) return
        const msg: Message = JSON.parse(e.data)
        if (msg.type === 'pending') {
          setReason('Подтвердите смену пульта на компьютере')
          return
        }
        if (msg.type === 'paired') {
          remember(remoteKey, msg.token)
          pairedKey = null
          return
        }
        if (msg.type === 'revoked') {
          stopped = true
          setState(initial)
          setConnected(false)
          remember(remoteKey, '')
          setReason('Пульт отключён. Откройте новую ссылку или отсканируйте QR-код на компьютере.')
          return
        }
        if (msg.type === 'warn') {
          warn(current.current.settings?.volume ?? 0)
          return
        }
        if (msg.type === 'focus') {
          window.focus()
          return
        }
        if (msg.type === 'sync') {
          const previous = current.current
          const clock = { ...msg.clock, savedAt: msg.clock.savedAt + performance.now() - msg.now }
          const next = { ...previous, now: msg.now }
          if (previous.game?.clock) next.game = { ...previous.game, clock }
          if (previous.board?.status === 'playing') next.board = { ...previous.board, clock }
          current.current = next
          setState(next)
          return
        }
        if (msg.type === 'snapshot') {
          ready.current = true
          const delta = performance.now() - msg.now
          for (const clock of [msg.game?.clock, msg.board?.clock]) if (clock) clock.savedAt += delta
          current.current = msg
          setState(msg)
          setConnected(true)
          setReason('')
          if (!greeted && (msg.owner || role === 'remote')) {
            greeted = true
            const ids = Object.entries(sentIds())
            if (ids.length) toast('Проверяем запись последнего действия…')
            for (const [commandId, gameId] of ids)
              ws.send(JSON.stringify({ type: 'command.status', commandId, gameId, payload: { id: commandId } }))
          }
          return
        }
        if (!('commandId' in msg) && msg.type !== 'rejected') return
        const cid = msg.commandId || ''
        const op = operations.get(cid)
        if (op) {
          clearTimeout(op.timeout)
          operations.delete(cid)
        }
        if (cid) track(cid)
        if (msg.type === 'rejected') {
          toast(msg.message, true)
          op?.finish(false)
          return
        }
        if (msg.type === 'confirmed' && msg.backup) saveBackup(msg.backup)
        if (msg.type === 'applied') {
          const r = msg.result
          if (typeof r.amountRub === 'number' && typeof r.bankRub === 'number') {
            const active = current.current.game
            const amount = active?.id === msg.gameId ? bank(active) : r.bankRub
            toast(
              String(r.name) + ' · +' + rub(r.amountRub) + ' · Банк ' + rub(amount),
              false,
              active?.id === msg.gameId ? String(r.actionId) : undefined,
            )
            if (role === 'remote') navigator.vibrate?.(18)
          } else if (!op) toast('Действие записано')
        }
        if (op) {
          const messages: Record<string, string> = {
            'action.undo': 'Действие отменено',
            'stage.start': 'Этап начался. Баи учтены.',
            'rules.edit': 'Структура игры обновлена',
            'game.complete': 'Итоги сохранены в истории',
            'template.save': 'Конфигурация сохранена',
            'template.delete': 'Конфигурация удалена',
            'backup.import': 'Данные восстановлены',
            'game.delete': 'Запись удалена',
            'tv.show': 'Итоги показаны на ТВ',
            'remote.disconnect': 'Пульт отключён',
          }
          if (messages[op.type]) toast(messages[op.type])
          op.finish(true)
        }
      }
      ws.onclose = () => {
        if (socket.current !== ws) return
        ready.current = false
        if (operations.size) toast('Нет связи. Проверим результат после подключения.', true)
        fail()
        setConnected(false)
        if (stopped) return
        setReason('Нет связи. Восстанавливаем подключение…')
        retry = window.setTimeout(join, 1200)
      }
    }
    const offline = () => {
      if (role !== 'remote') return
      ready.current = false
      setConnected(false)
      setReason('Нет связи. Восстанавливаем подключение…')
      socket.current?.close()
    }
    window.addEventListener('offline', offline)
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    join()
    return () => {
      stopped = true
      window.removeEventListener('offline', offline)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      window.clearTimeout(retry)
      socket.current?.close()
      fail()
    }
  }, [toast])

  const send = useCallback<Send>(async (type, payload = {}) => {
    const ws = socket.current
    if (!ready.current || !ws || ws.readyState !== WebSocket.OPEN) {
      toast('Нет связи. Команда не отправлена.', true)
      return false
    }
    const game = current.current.game
    if (type === 'rebuy.add') {
      const key = game?.id + ':' + payload.playerId
      const now = performance.now()
      if (lastBuy.current.key === key && now - lastBuy.current.at < 500) return false
      lastBuy.current = { key, at: now }
    }
    if (gameCommands.test(type) && Object.keys(sentIds()).length) {
      toast('Дождитесь подтверждения предыдущего действия')
      return false
    }
    const commandId = uid()
    const gameId = type === 'game.create' ? uid() : game?.id
    const next = {
      type,
      payload,
      gameId,
      commandId,
      expectedRevision: game?.revision ?? 0,
      stageId: game?.rounds.at(-1)?.stageId,
    }
    if (type === 'timer.pause' && game?.clock)
      next.payload = {
        ...payload,
        intervalId: game.rules.stages[game.rounds.length - 1]?.levels[game.clock.index]?.id,
      }
    if (gameId && gameCommands.test(type)) track(commandId, gameId)
    return new Promise<boolean>((finish) => {
      const timeout = window.setTimeout(() => ws.close(), 12000)
      requests.current.set(commandId, { finish, type, timeout })
      ws.send(JSON.stringify(next))
    })
  }, [])
  return {
    state,
    connected,
    reason,
    notice,
    toast,
    send,
    clear: () => setNotice(null),
    getState: () => current.current,
  }
}
