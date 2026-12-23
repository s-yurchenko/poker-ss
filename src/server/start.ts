import { mkdirSync, existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { pokerServer } from './server.ts'

async function run() {
  if (Number(process.versions.node.split('.')[0]) < 24)
    throw Error('Для запуска Poker SS требуется Node.js 24 или новее.')
  const profile = process.env.POKER_DATA_DIR || join(homedir(), '.poker-ss')
  const webRoot = process.argv[1].endsWith('.ts') ? resolve('dist') : dirname(process.argv[1])
  if (!existsSync(join(webRoot, 'index.html'))) throw Error('Сначала соберите сайт командой npm run build')
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  const app = await pokerServer({
    port: Number(process.env.POKER_PORT || 4173),
    dbPath: join(profile, 'poker.sqlite'),
    webRoot,
  })
  console.log(
    '♠ Poker SS   ' +
      app.url +
      '\nДанные · ' +
      profile +
      '\nОставьте это окно открытым во время игры. Для остановки нажмите Ctrl+C.',
  )
  if (process.argv.includes('--open')) {
    const browser =
      process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
    spawn(browser, [app.url], { stdio: 'ignore', detached: true })
      .on('error', () => console.log('Откройте ' + app.url + ' в браузере.'))
      .unref()
  }
  const stop = () => {
    app.close()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
run().catch((e) => {
  console.error(e.code === 'EADDRINUSE' ? 'Порт занят. Проверьте, запущен ли Poker SS.' : e.message)
  process.exitCode = 1
})
