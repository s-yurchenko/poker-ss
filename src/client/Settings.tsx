import { useEffect, useRef, useState } from 'react'
import { Check, Clipboard, Download, FileUp, Info, QrCode, Smartphone, Volume2, VolumeX, X } from 'lucide-react'
import QRCode from 'qrcode'
import type { Send } from '../shared/types.ts'
import type { Snapshot } from '../shared/wire.ts'
import './settings.css'

type Props = { state: Snapshot; send: Send; initialRemote: boolean }

export function SettingsPage({ state, send, initialRemote }: Props) {
  const remoteSection = useRef<HTMLElement>(null)
  const remoteHeading = useRef<HTMLHeadingElement>(null)
  const linkField = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const importDialog = useRef<HTMLDialogElement>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [selectedIP, setSelectedIP] = useState('')
  const [qr, setQr] = useState<{ link: string; url: string } | null>(null)
  const [qrError, setQrError] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'selected'>('idle')
  const [backup, setBackup] = useState<{ name: string; data: unknown } | null>(null)
  const [fileError, setFileError] = useState('')
  const [importFailed, setImportFailed] = useState(false)
  const [busy, setBusy] = useState('')
  const settings = state.settings
  const [volume, setVolume] = useState(settings?.volume ?? 100)
  const volumeEditing = useRef(false)
  const addresses = state.addresses ?? []
  const activeAddress = state.link ? new URL(state.link).hostname : null
  const selectedAddress = activeAddress ?? (addresses.includes(selectedIP) ? selectedIP : (addresses[0] ?? ''))

  useEffect(() => {
    if (!initialRemote) return
    remoteSection.current?.scrollIntoView({ block: 'start' })
    remoteHeading.current?.focus({ preventScroll: true })
  }, [initialRemote])
  useEffect(() => {
    if (!volumeEditing.current && settings) setVolume(settings.volume)
  }, [settings?.volume, settings])
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current)
    },
    [],
  )
  useEffect(() => {
    setCopyState('idle')
    setQrError('')
    if (!state.link) return
    let current = true
    const link = state.link
    void QRCode.toDataURL(link, { errorCorrectionLevel: 'M', width: 256, margin: 3 })
      .then((url) => {
        if (current) setQr({ link, url })
      })
      .catch(() => {
        if (current) setQrError('QR-код недоступен. Откройте ссылку вручную.')
      })
    return () => {
      current = false
    }
  }, [state.link])
  useEffect(() => {
    if (!backup) return
    const dialog = importDialog.current
    dialog?.showModal()
    return () => {
      if (dialog?.open) dialog.close()
    }
  }, [backup])

  const run = async (type: string, payload?: Record<string, unknown>) => {
    if (busy) return false
    setBusy(type)
    try {
      return await send(type, payload)
    } finally {
      setBusy('')
    }
  }
  const saveVolume = async (value: number) => {
    if (!volumeEditing.current) return
    volumeEditing.current = false
    if (!settings || value === settings.volume) return
    if (!(await run('settings', { ...settings, volume: value }))) setVolume(settings.volume)
  }
  const copy = async () => {
    if (!state.link) return
    if (copyTimer.current) clearTimeout(copyTimer.current)
    try {
      await navigator.clipboard.writeText(state.link)
      setCopyState('copied')
    } catch {
      const field = linkField.current
      field?.focus()
      field?.select()
      try {
        setCopyState(document.execCommand('copy') ? 'copied' : 'selected')
      } catch {
        setCopyState('selected')
      }
    }
    copyTimer.current = setTimeout(() => setCopyState('idle'), 3_000)
  }
  const readFile = async (file?: File) => {
    setFileError('')
    if (!file) return
    if (file.size > 7_000_000) {
      setFileError('Выберите JSON-файл размером до 7 МБ.')
      return
    }
    try {
      const data: unknown = JSON.parse(await file.text())
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Expected object')
      setBackup({ name: file.name, data })
    } catch {
      setFileError('Не удалось прочитать файл. Выберите JSON-копию Poker SS.')
    }
  }
  const closeImport = () => {
    setImportFailed(false)
    setBackup(null)
    requestAnimationFrame(() => document.getElementById('ps-settings-import')?.focus())
  }
  const busySettings = Boolean(busy)
  const remoteStatus = state.paired ? 'Доступ разрешён' : 'Пульт не подключён'

  return (
    <section className="ps-settings">
      <h1>Настройки</h1>
      <div className="ps-settings-grid">
        <section className="panel ps-settings-card" aria-labelledby="ps-settings-sound">
          <header>
            <Volume2 aria-hidden="true" size={21} />
            <h2 id="ps-settings-sound">Звук</h2>
          </header>
          <div className="ps-settings-row">
            <div>
              <strong>Предупреждение таймера</strong>
              <p>Короткий сигнал за 10 секунд до конца отсчёта.</p>
            </div>
            <button
              type="button"
              className={settings?.sound ? 'primary' : undefined}
              disabled={!settings || busySettings}
              aria-pressed={settings?.sound ?? false}
              aria-label="Предупреждение таймера"
              onClick={() => settings && void run('settings', { ...settings, sound: !settings.sound })}
            >
              {settings?.sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
              {settings?.sound ? 'Включено' : 'Выключено'}
            </button>
          </div>
          <label className="ps-settings-range">
            <span>
              Громкость <output>{volume}%</output>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              disabled={!settings || busySettings}
              onChange={(event) => {
                volumeEditing.current = true
                setVolume(event.currentTarget.valueAsNumber)
              }}
              onPointerUp={(event) => void saveVolume(event.currentTarget.valueAsNumber)}
              onPointerCancel={(event) => void saveVolume(event.currentTarget.valueAsNumber)}
              onKeyUp={(event) => void saveVolume(event.currentTarget.valueAsNumber)}
              onBlur={(event) => void saveVolume(event.currentTarget.valueAsNumber)}
            />
          </label>
        </section>
        <section
          ref={remoteSection}
          className="panel ps-settings-card ps-settings-remote"
          aria-labelledby="ps-settings-remote"
        >
          <header>
            <Smartphone aria-hidden="true" size={21} />
            <h2 id="ps-settings-remote" ref={remoteHeading} tabIndex={-1}>
              Пульт
            </h2>
            <span className="ps-settings-badge" data-paired={Boolean(state.paired)}>
              {remoteStatus}
            </span>
          </header>
          <p>Подключите телефон и компьютер к одной доверенной домашней сети.</p>
          {!addresses.length && !state.paired && !state.link ? (
            <>
              <p className="ps-settings-warning">
                Адрес домашней сети не найден. Проверьте подключение компьютера к Wi-Fi.
              </p>
              <button type="button" onClick={() => void run('network.refresh')}>
                Проверить сеть
              </button>
            </>
          ) : (
            <>
              {addresses.length > 1 && (!state.paired || activeAddress) && (
                <label className="ps-settings-address">
                  Адрес компьютера
                  <select
                    value={selectedAddress}
                    disabled={Boolean(activeAddress) || Boolean(state.paired) || busySettings}
                    onChange={(event) => setSelectedIP(event.currentTarget.value)}
                  >
                    {activeAddress && !addresses.includes(activeAddress) && <option>{activeAddress}</option>}
                    {addresses.map((ip) => (
                      <option key={ip}>{ip}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="ps-settings-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={!selectedAddress || busySettings}
                  onClick={() => void run('remote.invite', { ip: selectedAddress })}
                >
                  <QrCode size={18} />
                  {state.paired
                    ? 'Создать ссылку для другого телефона'
                    : state.link
                      ? 'Обновить ссылку'
                      : 'Создать ссылку'}
                </button>
                {(state.paired || state.link) && (
                  <button type="button" disabled={busySettings} onClick={() => void run('remote.disconnect')}>
                    Сбросить доступ
                  </button>
                )}
              </div>
            </>
          )}
          {state.link && (
            <div className="ps-settings-invite">
              {qr?.link === state.link && (
                <img src={qr.url} width={148} height={148} alt="Одноразовый QR-код для подключения пульта" />
              )}
              <div className="ps-settings-link">
                <h3>Одноразовая ссылка</h3>
                <p>{qrError || 'Отсканируйте код или откройте ссылку на телефоне.'}</p>
                <input
                  ref={linkField}
                  readOnly
                  aria-label="Ссылка на пульт"
                  value={state.link}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button type="button" onClick={() => void copy()}>
                  {copyState === 'copied' ? <Check size={17} /> : <Clipboard size={17} />}
                  {copyState === 'copied' ? 'Скопировано' : 'Копировать ссылку'}
                </button>
                <span className="ps-settings-sr" role="status">
                  {copyState === 'copied'
                    ? 'Ссылка скопирована'
                    : copyState === 'selected'
                      ? 'Ссылка выделена. Скопируйте её вручную.'
                      : ''}
                </span>
                {copyState === 'selected' && <p>Ссылка выделена. Скопируйте её вручную.</p>}
              </div>
            </div>
          )}
        </section>
        <section className="panel ps-settings-card" aria-labelledby="ps-settings-data">
          <header>
            <Download aria-hidden="true" size={21} />
            <h2 id="ps-settings-data">Данные</h2>
          </header>
          <p>Копия содержит шаблоны, имена и выплаты завершённых игр. Текущая игра хранится только на компьютере.</p>
          <div className="ps-settings-actions">
            <button type="button" disabled={busySettings} onClick={() => void run('backup.export')}>
              <Download size={17} />
              Выгрузить файл
            </button>
            <button
              type="button"
              id="ps-settings-import"
              disabled={busySettings}
              onClick={() => fileInput.current?.click()}
            >
              <FileUp size={17} />
              Выбрать файл
            </button>
            <input
              type="file"
              hidden
              ref={fileInput}
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                void readFile(file)
              }}
            />
          </div>
          {fileError && (
            <p className="ps-settings-warning" role="status">
              {fileError}
            </p>
          )}
        </section>
        <section className="panel ps-settings-card" aria-labelledby="ps-settings-about">
          <header>
            <Info aria-hidden="true" size={21} />
            <h2 id="ps-settings-about">О приложении</h2>
          </header>
          <p>
            <strong>Poker SS{state.version ? ` · ${state.version}` : ''}</strong>
          </p>
          <p>Обновления устанавливаются вручную. Сохраните копию данных и распакуйте новую версию в отдельную папку.</p>
        </section>
      </div>
      {backup && (
        <dialog
          ref={importDialog}
          className="ps-settings-dialog"
          aria-labelledby="ps-settings-restore"
          onCancel={(event) => {
            event.preventDefault()
            if (!busy) closeImport()
          }}
        >
          <header>
            <h2 id="ps-settings-restore">Восстановить данные?</h2>
            <button
              type="button"
              className="ps-settings-icon"
              autoFocus
              aria-label="Закрыть"
              disabled={busySettings}
              onClick={closeImport}
            >
              <X size={20} />
            </button>
          </header>
          <p>Конфигурации и история из файла «{backup.name}» будут добавлены к сохранённым данным.</p>
          {importFailed && (
            <p className="ps-settings-warning" role="alert">
              Импорт не выполнен. Проверьте формат файла и возможные конфликты с сохранёнными играми.
            </p>
          )}
          <div className="ps-settings-actions">
            <button type="button" disabled={busySettings} onClick={closeImport}>
              Отмена
            </button>
            <button
              type="button"
              className="primary"
              disabled={busySettings}
              onClick={async () => {
                if (await run('backup.import', { data: backup.data })) closeImport()
                else setImportFailed(true)
              }}
            >
              Восстановить
            </button>
          </div>
        </dialog>
      )}
    </section>
  )
}
