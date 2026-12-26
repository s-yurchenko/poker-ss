import '@fontsource-variable/inter'
import './base.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig, motion } from 'motion/react'
import { CheckCircle2, CircleAlert, Monitor, Settings, Smartphone, Trash2, WifiOff, X } from 'lucide-react'
import type { Game, Rules, Send, Template } from '../shared/types.ts'
import { role, useRoom } from './useRoom.ts'
import { uid } from './utils.ts'
import { Archive, Library } from './Library.tsx'
import { Editor } from './Editor.tsx'
import { Preparation } from './Preparation.tsx'
import { Play } from './Play.tsx'
import { TV } from './TV.tsx'
import { SettingsPage } from './Settings.tsx'
import { Results } from './Results.tsx'

type Room = ReturnType<typeof useRoom>
type Page = 'home' | 'game' | 'history' | 'settings' | 'remoteSettings' | 'detail' | 'choose' | 'editor'
type Editing = {
  mode: 'new' | 'saved' | 'current'
  rules: Rules
  id: string
  back: Page
  revision?: number
}
type Question = {
  title: string
  body: string
  yes: string
  accept: () => void
  no?: string
  decline?: () => void
  danger?: boolean
}

function Confirm({ question, close }: { question: Question; close: () => void }) {
  const element = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = element.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const cancel = () => {
    close()
    question.decline?.()
  }
  return (
    <dialog ref={element} onCancel={cancel} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{question.title}</h2>
      <p>{question.body}</p>
      <div className="row dialog-buttons">
        <button onClick={cancel}>{question.no ?? 'Отмена'}</button>
        <button
          className={question.danger ? 'danger' : 'primary'}
          onClick={() => {
            close()
            question.accept()
          }}
        >
          {question.yes}
        </button>
      </div>
    </dialog>
  )
}
function Logo() {
  return (
    <strong className="logo">
      <img alt="" src="/spade.svg" />
      Poker SS
    </strong>
  )
}
function Status({ text }: { text: string }) {
  return (
    <main className="status-page">
      <Logo />
      <p role="status">{text}</p>
    </main>
  )
}
function Phone({ state, connected, send, reason }: Room) {
  if (!connected && !state.game) return <Status text={reason} />
  if (!state.game) {
    const text =
      state.phase === 'between_stages'
        ? 'Ожидаем следующий этап'
        : state.phase === 'settlement' || state.phase === 'completed'
          ? 'Игра завершена'
          : 'Пульт подключён. Ожидаем начала игры.'
    return <Status text={text} />
  }
  return (
    <main className="phone">
      <header className="row between">
        <Logo />
        <span className="muted">{state.game.rules.stages[state.game.rounds.length - 1]?.title}</span>
      </header>
      <Play
        game={state.game}
        send={send}
        connected={connected}
        remote
        sound={false}
        onSound={() => {}}
        onEdit={() => {}}
      />
    </main>
  )
}

function Host({ state, connected, send, toast, getState }: Room) {
  const { game, history = [], templates = [], settings } = state
  const [page, setPage] = useState<Page>('home')
  const [editing, setEditing] = useState<Editing>()
  const [detailId, setDetailId] = useState('')
  const [question, setQuestion] = useState<Question>()
  const tv = useRef<Window | null>(null)
  const flushBonus = useRef<(() => Promise<boolean>) | null>(null)
  const registerBonusFlush = useCallback((fn: typeof flushBonus.current) => {
    flushBonus.current = fn
  }, [])
  const detail = history.find((g) => g.id === detailId)
  const phase = page === 'game' ? game?.phase : undefined
  const section = page === 'detail' || page === 'history' ? 'history'
    : page === 'remoteSettings' || page === 'settings' ? 'settings' : 'home'
  const showTV = (focus = true) => {
    if (!tv.current || tv.current.closed)
      tv.current = window.open('/tv', 'pokerSSBoard', 'popup,width=1280,height=720')
    if (!tv.current) toast('Разрешите всплывающие окна и откройте ТВ-табло ещё раз', true)
    else if (focus) tv.current.focus()
  }
  const go = async (next: Page) => {
    if (flushBonus.current && next !== page && getState().game && !(await flushBonus.current())) return
    setPage(next === 'game' && !getState().game ? 'home' : next)
  }
  const open = (g: Game) => {
    setDetailId(g.id)
    go('detail')
  }
  const start = async (rules: Rules, sourceId?: string, players: Game['players'] = []) => {
    if (getState().game) {
      toast('Сначала завершите активную игру или отмените подготовку', true)
      return false
    }
    const ok = await send('game.create', { sourceId, rules, players: players.map(({ name }) => ({ id: uid(), name })) })
    if (ok) setPage('game')
    return ok
  }
  const saveGame = async (rules: Rules, id: string, launch: boolean) => {
    if (!(await send('template.save', { id, rules }))) return false
    setPage('home')
    if (launch) await start(rules, id)
    return true
  }
  const edit = (rules: Rules, id?: string) => {
    setEditing({ mode: id ? 'saved' : 'new', rules, id: id ?? uid(), back: page })
    go('editor')
  }
  const editGame = () => {
    const g = getState().game
    if (!g) return
    setEditing({ mode: 'current', rules: g.rules, id: g.id, revision: g.revision, back: 'game' })
    go('editor')
  }
  const save = async (rules: Rules, action: 'save' | 'start' | 'future') => {
    if (!editing) return false
    if (editing.mode !== 'current') return saveGame(rules, editing.id, action === 'start')
    const current = getState().game
    if (!current || current.id !== editing.id || current.phase !== game?.phase)
      throw Error('Игра изменилась. Откройте настройки заново.')
    if (current.revision !== editing.revision && JSON.stringify(current.rules) !== JSON.stringify(editing.rules))
      throw Error('Правила изменились на другом экране. Сверьте их перед сохранением.')
    const payload = { rules, saveForFuture: action === 'future' }
    const ok =
      current.phase === 'draft'
        ? await send('draft.edit', { ...payload, players: current.players, bonus: current.bonus })
        : await send('rules.edit', payload)
    if (ok) {
      if (payload.saveForFuture) toast('Правила сохранены и для следующих запусков')
      go('game')
    }
    return ok
  }
  const remove = (kind: 'saved' | 'draft' | 'history', { id, rules }: Template) => {
    const title = { saved: 'Удалить игру?', draft: 'Отменить подготовку?', history: 'Удалить из истории?' }[kind]
    const body = {
      saved: `«${rules.name}» исчезнет из «Моих игр». Сыгранные партии останутся в истории.`,
      draft: `Состав и разовые изменения правил «${rules.name}» будут удалены. Настройки в «Моих играх» сохранятся.`,
      history: `Результаты игры «${rules.name}» и состав участников будут удалены. «Мои игры» останутся без изменений.`,
    }[kind]
    setQuestion({
      title, body,
      no: kind === 'draft' ? 'Назад' : 'Отмена',
      yes: kind === 'draft' ? 'Отменить подготовку' : 'Удалить',
      danger: true,
      accept: async () => {
        if (await send(kind === 'saved' ? 'template.delete' : 'game.delete', { id }))
          go(kind === 'history' ? 'history' : 'home')
      },
    })
  }
  const results: Send = async (type, payload) => {
    if (type === 'tv.show' && (!tv.current || tv.current.closed)) showTV(false)
    const ok = await send(type, payload)
    if (ok && type === 'game.complete' && game) open(game)
    return ok
  }
  const switchSound = () => settings && void send('settings', { ...settings, sound: !settings.sound })
  useEffect(() => {
    if (page !== 'remoteSettings') window.scrollTo(0, 0)
    const heading = document.querySelector<HTMLElement>('#content h1')
    if (heading && page !== 'remoteSettings' && document.activeElement?.tagName !== 'INPUT') {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
  }, [page, phase, state.owner])
  if (!state.owner)
    return (
      <main className="status-page">
        <Logo />
        <h1>Игра открыта в другой вкладке</h1>
        <p>Управлять игрой можно из одной вкладки ведущего.</p>
        <div className="row">
          <button
            onClick={async () => {
              if (await send('host.focus'))
                setTimeout(() => {
                  if (document.hasFocus())
                    toast('Если браузер заблокировал переход, выберите первую вкладку Poker SS вручную.')
                }, 300)
            }}
          >
            Перейти в первую вкладку
          </button>
          <button className="primary" onClick={() => send('host.take')}>
            Управлять отсюда
          </button>
        </div>
      </main>
    )

  function content() {
    if (page === 'editor' && editing)
      return (
        <Editor
          initial={editing.rules}
          live={editing.mode === 'current' && game?.phase !== 'draft' ? (game ?? undefined) : undefined}
          onCancel={() => go(editing.back)}
          onSave={save}
          mode={editing.mode}
          canStart={!game && editing.mode !== 'current'}
        />
      )
    if (page === 'game' && game) {
      if (game.phase === 'draft' || game.phase === 'between_stages')
        return (
          <Preparation
            game={game}
            send={send}
            registerBonusFlush={registerBonusFlush}
            onEdit={editGame}
            onDiscard={() => remove('draft', game)}
          />
        )
      if (game.phase === 'playing')
        return (
          <Play
            game={game}
            send={send}
            connected={connected}
            remote={false}
            onEdit={editGame}
            sound={!!settings?.sound}
            onSound={switchSound}
          />
        )
      if (game.phase === 'settlement')
        return (
          <Results
            game={game}
            send={results}
            showing={state.shownId === game.id}
            readOnly={false}
            onBack={() => go('home')}
            onRepeat={() => {}}
          />
        )
    }
    if (page === 'detail' && detail)
      return (
        <>
          <Results
            game={detail}
            send={results}
            showing={state.shownId === detail.id}
            readOnly
            onBack={() => go('history')}
            onRepeat={() => start(detail.rules, undefined, detail.players)}
          />
          <button className="danger" onClick={() => remove('history', detail)}>
            <Trash2 size={17} />
            Удалить из истории
          </button>
        </>
      )
    if (page === 'history' || page === 'detail') return <Archive games={history} open={open} />
    if (page === 'settings' || page === 'remoteSettings')
      return <SettingsPage state={state} send={send} initialRemote={page === 'remoteSettings'} />
    return (
      <Library
        choosing={page === 'choose'}
        game={game}
        connected={connected}
        templates={templates}
        restored={state.restored}
        proceed={() => go('game')}
        choose={(open) => go(open ? 'choose' : 'home')}
        begin={(rules, id) => id ? start(rules, id) : saveGame(rules, uid(), true)}
        edit={edit}
        remove={(template) => remove('saved', template)}
      />
    )
  }

  return (
    <>
      <header className="mast">
        <div className="shell">
          <button className="brand" onClick={() => go('home')} aria-label="Poker SS · Игры">
            <Logo />
          </button>
          <nav aria-label="Разделы">
            {(
              [
                ['home', 'Игры'],
                ['history', 'История'],
              ] as const
            ).map(([id, name]) => (
              <button key={id} onClick={() => go(id)} aria-current={section === id ? 'page' : undefined}>
                {name}
                {id === 'home' && game && <span className="live-dot" />}
              </button>
            ))}
          </nav>
          <div className="row mast-actions">
            <button onClick={() => showTV()} aria-label="ТВ-табло" title="Открыть ТВ-табло">
              <Monitor size={18} />
              <span>ТВ-табло</span>
            </button>
            <button
              onClick={() => go('remoteSettings')}
              aria-label="Пульт"
              title="Подключить пульт"
              data-active={state.paired}
            >
              <Smartphone size={18} />
              <span>Пульт</span>
            </button>
            <button
              className="icon"
              aria-label="Настройки"
              title="Настройки"
              aria-current={section === 'settings' ? 'page' : undefined}
              onClick={() => go('settings')}
            >
              <Settings size={19} />
            </button>
          </div>
        </div>
      </header>
      {!connected && (
        <div className="offline" role="alert">
          <WifiOff size={17} />
          Нет связи. Показаны последние сохранённые данные.
        </div>
      )}
      <motion.main
        id="content"
        className="shell"
        key={page + phase}
        initial={{ opacity: 0.65 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.14 }}
      >
        {content()}
      </motion.main>
      {question && <Confirm question={question} close={() => setQuestion(undefined)} />}
      {state.replacement && (
        <Confirm
          close={() => {}}
          question={{
            title: 'Сменить пульт?',
            body: 'Подключить новый телефон и отключить предыдущий?',
            yes: 'Подключить',
            no: 'Отклонить',
            accept: () => send('remote.replace'),
            decline: () => send('remote.decline'),
          }}
        />
      )}
    </>
  )
}

function App() {
  const room = useRoom()
  const { state, connected, reason, notice, clear, send } = room
  if (role === 'tv') return <TV board={state.board ?? { status: 'waiting' }} connected={connected} />
  return (
    <>
      {role === 'remote' ? <Phone {...room} /> : state.now ? <Host {...room} /> : <Status text={reason} />}
      {notice && (
        <div className={'toast' + (notice.error ? ' error' : '')} role={notice.error ? 'alert' : 'status'}>
          {notice.error ? <CircleAlert size={20} /> : <CheckCircle2 size={20} />}
          <span>{notice.text}</span>
          {notice.actionId && (
            <button
              onClick={() => {
                clear()
                void send('action.undo', { actionId: notice.actionId })
              }}
            >
              Отменить
            </button>
          )}
          <button className="icon plain" onClick={clear} aria-label="Закрыть уведомление">
            <X size={17} />
          </button>
        </div>
      )}
    </>
  )
}
document.title = role === 'tv' ? 'Табло · Poker SS' : role === 'remote' ? 'Пульт · Poker SS' : 'Poker SS'
createRoot(document.getElementById('root')!).render(
  <MotionConfig reducedMotion="user">
    <App />
  </MotionConfig>,
)
