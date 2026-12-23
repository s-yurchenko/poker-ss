import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright'
import { pokerServer } from '../src/server/server.ts'
import { settlement } from '../src/domain/game.ts'

const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = (page, name) => button(page, name).click()
const see = (page, text) => page.getByText(text).first().waitFor({ state: 'visible' })

async function eliminate(page, name) {
  await click(page, 'Действия · ' + name)
  await click(page, 'Отметить вылет')
  await click(page, 'Подтвердить вылет')
  await page.locator('dialog').waitFor({ state: 'detached' })
}

async function finish(page, label) {
  await click(page, label)
  await click(page.locator('dialog'), label)
}

test('контрольный вечер, пульт, итоги на ТВ, архив, перенос и повтор', { timeout: 180_000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'poker-evening-'))
  const serve = (name) =>
    pokerServer({
      port: 0,
      webRoot: resolve('dist'),
      dbPath: join(temp, name),
      addresses: ['127.0.0.1'],
    })
  const app = await serve('first.sqlite')
  const target = await serve('second.sqlite')
  t.after(() => {
    app.close()
    target.close()
    rmSync(temp, { recursive: true, force: true })
  })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const errors = []
  const ctx = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1366, height: 768 } })
  ctx.setDefaultTimeout(10_000)
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
  ctx.on('request', (r) => {
    if (new URL(r.url()).hostname !== '127.0.0.1') errors.push(r.url())
  })
  const host = await ctx.newPage()
  await host.goto(app.url)
  await see(host, 'Новая игра')
  // Edit a built-in configuration as a new template. It stays empty until the host adds players.
  await click(host, 'Конфигурации')
  await click(host, /Скопировать в мои шаблоны · Пятничный/)
  await host.getByLabel('Название игры').fill('Домашний покер')
  await click(host, 'Сохранить')
  await see(host, 'Домашний покер')
  await click(host, 'Главная')
  await click(host, /Быстрый старт · Домашний/)
  await see(host, 'Подготовка игры')
  assert.equal(await host.locator('.prep-roster li').count(), 0)
  for (const name of ['Александр', 'Дмитрий', 'Иван', 'Пётр']) {
    await host.getByPlaceholder('Имя участника').fill(name)
    await click(host, 'Добавить')
    await host.locator('.prep-person').getByText(name).waitFor()
  }
  await click(host, 'Начать этап')
  await see(host, /2\s*000/)
  const popup = host.waitForEvent('popup')
  await click(host, 'ТВ-табло')
  const tv = await popup
  await see(tv, /Уровень 1/i)
  await click(host, 'Пульт')
  await click(host, 'Создать ссылку')
  await host.locator('.ps-settings-invite img').waitFor()
  const phone = await ctx.newPage()
  await phone.setViewportSize({ width: 375, height: 667 })
  await phone.goto(await host.getByLabel('Ссылка на пульт').inputValue())
  await see(phone, 'Дмитрий')
  assert.equal(new URL(phone.url()).hash, '')
  await click(host, 'Игра')
  await click(phone, 'Пауза')
  await see(tv, 'Пауза')
  await button(phone, 'Ребай · Дмитрий').dblclick()
  await see(host, /2\s*300/)
  await click(host, 'Ребай · Иван')
  await see(phone, /2\s*600/)
  await click(phone, 'Продолжить')
  for (const name of ['Пётр', 'Иван', 'Александр']) await eliminate(host, name)
  await finish(host, 'Завершить этап')
  await see(host, 'Следующий этап')
  for (const [name, value] of [
    ['Дмитрий', '5000'],
    ['Александр', '3000'],
    ['Иван', '1000'],
  ]) {
    await host.getByLabel(new RegExp('Бонус участника ' + name)).fill(value)
  }
  await click(host, 'Главная')
  await click(host, 'Продолжить')
  assert.equal(await host.getByLabel(/Бонус участника Иван/).inputValue(), '1000')
  await click(host, 'Начать этап')
  await see(host, /4\s*600/)
  assert.equal(await host.locator('.ps-rebuy').count(), 0)
  for (const name of ['Пётр', 'Иван', 'Дмитрий']) await eliminate(host, name)
  await finish(host, 'Завершить игру')
  await see(host, 'Итоги вечера')
  await click(host, 'Добавить')
  await host.getByPlaceholder('Баунти').fill('Баунти')
  await host.locator('dialog select').selectOption({ label: 'Иван' })
  await host.getByLabel('Сумма, ₽').fill('600')
  await click(host, 'Сохранить награду')
  await see(host, /2\s*400/)
  assert.doesNotMatch(await tv.locator('body').innerText(), /₽|Александр/)
  await click(host, 'Показать итоги на ТВ')
  await see(tv, 'Александр')
  await see(tv, /1\s*600/)
  await click(host, 'Сохранить итоги')
  await see(host, 'Завершённый вечер')
  await host.reload()
  await see(host, 'Домашний покер')
  await click(host, 'Настройки')
  const download = host.waitForEvent('download')
  await click(host, 'Выгрузить файл')
  const file = join(temp, 'backup.json')
  await (await download).saveAs(file)
  const archive = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(archive.games.length, 1)
  assert.equal(archive.templates.length, 1)
  const { rows, bank, balance } = settlement(archive.games[0].game)
  assert.equal(bank, 4600)
  assert.equal(balance, 0)
  assert.deepEqual(
    rows.map((r) => [r.payout, r.net]),
    [
      [2400, 1400],
      [1600, 300],
      [600, -700],
      [0, -1000],
    ],
  )

  const other = await ctx.newPage()
  await other.goto(target.url)
  await click(other, 'Настройки')
  await other.locator('input[type=file]').setInputFiles(file)
  await click(other, 'Восстановить')
  await see(other, 'Данные восстановлены')
  await click(other, 'История')
  await other.getByLabel('Поиск по названию').fill('домашний')
  await other.locator('.history-list button').click()
  await see(other, /2\s*400/)
  await click(other, 'Повторить игру')
  await see(other, 'Подготовка игры')
  assert.equal(await other.locator('.prep-roster li').count(), 4)
  assert.equal(await other.locator('.prep-bonus input').first().inputValue(), '')
  await click(other, 'Отменить подготовку')
  await click(other.locator('dialog'), 'Удалить')
  await click(other, 'История')
  await other.locator('.history-list button').click()
  await click(other, 'Удалить из истории')
  await click(other.locator('dialog'), 'Отмена')
  await click(other, 'Удалить из истории')
  await click(other.locator('dialog'), 'Удалить')
  await see(other, 'Здесь появятся итоги завершённых игр')
  assert.deepEqual(errors, [])
})
