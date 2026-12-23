import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { chromium } from 'playwright'
import { pokerServer } from '../src/server/server.ts'
import { Store } from '../src/server/storage/store.ts'

test('сигнал слышен только у ведущего и не повторяется на смене уровня', { timeout: 60_000 }, async t => {
  const temp = mkdtempSync(resolve(tmpdir(), 'poker-audio-'))
  const dbPath = resolve(temp, 'db.sqlite')
  const store = new Store(dbPath)
  store.saveTemplate({
    id: 'short',
    rules: {
      schemaVersion: 1,
      name: 'Проверка таймера',
      shares: [100],
      stages: [{
        id: 'stage', title: 'Турнир', stack: 1000, price: 0, rebuys: false, chips: 0, rebuy: 0, until: 0,
        levels: [
          { id: 'one', min: 0.2, sb: 25, bb: 50, rest: false },
          { id: 'two', min: 0.2, sb: 50, bb: 100, rest: false },
        ],
      }],
    },
  })
  store.close()
  const app = await pokerServer({ dbPath, port: 0, webRoot: resolve('dist'), addresses: [] })
  t.after(() => {
    app.close()
    rmSync(temp, { recursive: true, force: true })
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const ctx = await browser.newContext({ locale: 'ru-RU' })
  // Count starts of real browser oscillators, independent of the test machine's sound hardware.
  await ctx.addInitScript(() => {
    window.signals = []
    const original = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (...args) {
      window.signals.push({ state: this.context.state, time: performance.now() })
      return original.apply(this, args)
    }
  })
  const host = await ctx.newPage()
  const tv = await ctx.newPage()
  await tv.goto(app.url + '/tv')
  await host.goto(app.url)
  const click = name => host.getByRole('button', { name, exact: true }).click()
  await click('Быстрый старт · Проверка таймера')
  for (const name of ['Иван', 'Пётр']) {
    await host.getByPlaceholder('Имя участника').fill(name)
    await click('Добавить')
    await host.locator('.prep-person').getByText(name).waitFor()
  }
  await click('Начать этап')
  await host.waitForFunction(() => window.signals.length > 0, null, { timeout: 8_000 })
  await click('Настройки')
  await click('Предупреждение таймера')
  await host.locator('button[aria-label="Предупреждение таймера"][aria-pressed=false]').waitFor()
  await tv.getByText('Уровень 2', { exact: true }).waitFor()
  await tv.getByText('Время вышло', { exact: true }).waitFor()
  assert.deepEqual(await host.evaluate(() => window.signals.map(s => s.state)), ['running'])
  assert.deepEqual(await tv.evaluate(() => window.signals), [])
  await host.reload()
  await click('Настройки')
  await host.locator('button[aria-label="Предупреждение таймера"][aria-pressed=false]').waitFor()
})
