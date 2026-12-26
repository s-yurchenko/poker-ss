import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { pokerServer } from '../src/server/server.ts'
import { Store } from '../src/server/storage/store.ts'

const webRoot = fileURLToPath(new URL('../dist/', import.meta.url))
const names = ['Александр', 'Дмитрий', 'Иван', 'Пётр', 'Владимир', 'Анна']
const templateName = 'Проверка экранов'
const stageName =
  'Финальный домашний турнир весенней серии с дополнительным этапом для всех участников вечерней встречи'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const fontsReady = (page) => page.evaluate(() => document.fonts.ready.then(() => undefined))

function seed(path) {
  const store = new Store(path)
  try {
    store.saveTemplate({
      id: 'display-test',
      rules: {
        schemaVersion: 1,
        name: templateName,
        shares: [100],
        stages: [
          {
            id: 'display-stage',
            title: stageName,
            stack: 10000,
            price: 500,
            rebuys: true,
            rebuy: 300,
            chips: 5000,
            until: 1,
            levels: [
              { id: 'one', min: 4, sb: 25, bb: 50, rest: false },
              { id: 'break', min: 3, sb: 0, bb: 0, rest: true },
              { id: 'two', min: 4, sb: 100, bb: 200, rest: false },
            ],
          },
        ],
      },
    })
  } finally {
    store.close()
  }
}

async function tvLayout(page, width, height, state) {
  await fontsReady(page)
  const layout = await page.evaluate(() => {
    const selectors = [
      '.ps-tv-overline',
      '.ps-tv-label',
      '.ps-tv-digits',
      '.ps-tv-stakes',
      '.ps-tv-footer',
      '.ps-tv-progress',
    ]
    const boxes = Object.fromEntries(
      selectors.map((selector) => {
        const element = document.querySelector(selector)
        if (!element) throw new Error(`Missing board element: ${selector}`)
        const { left, right, top, bottom } = element.getBoundingClientRect()
        return [selector, { left, right, top, bottom }]
      }),
    )
    return { boxes, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }
  })
  const context = `${state} at ${width}×${height}`
  assert.ok(
    layout.width <= width && layout.height <= height,
    `${context}: document overflows ${JSON.stringify(layout)}`,
  )
  let previousBottom = 0
  for (const [selector, box] of Object.entries(layout.boxes)) {
    assert.ok(
      Math.abs((box.left + box.right) / 2 - width / 2) <= 2,
      `${context}: ${selector} is off the centre axis ${JSON.stringify(box)}`,
    )
    assert.ok(
      box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height,
      `${context}: ${selector} exceeds viewport ${JSON.stringify(box)}`,
    )
    assert.ok(
      box.top >= previousBottom - 1,
      `${context}: ${selector} overlaps the preceding row ${JSON.stringify(box)}`,
    )
    previousBottom = box.bottom
  }
}

async function bounds(locator) {
  const rect = await locator.boundingBox()
  assert.ok(rect, 'Expected a visible element')
  return rect
}

test('Геометрия ТВ и управление пультом с шестью игроками', { timeout: 45_000 }, async (t) => {
  await access(join(webRoot, 'index.html'))
  const temp = await mkdtemp(join(tmpdir(), 'poker-ss-display-'))
  let app
  let browser
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      app?.close()
      await rm(temp, { recursive: true, force: true })
    }
  })
  const dbPath = join(temp, 'db.sqlite')
  seed(dbPath)
  app = await pokerServer({ dbPath, port: 0, webRoot, addresses: ['127.0.0.1'] })
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const desktop = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
  const mobile = await browser.newContext({
    viewport: { width: 375, height: 667 },
    locale: 'ru-RU',
    hasTouch: true,
    isMobile: true,
  })
  desktop.setDefaultTimeout(5000)
  mobile.setDefaultTimeout(5000)
  const errors = []
  for (const context of [desktop, mobile])
    context.on('page', (page) => {
      page.on('pageerror', (error) => errors.push(error.message))
    })

  const host = await desktop.newPage()
  await host.goto(app.url)
  await button(host, `Запустить · ${templateName}`).click()
  for (const name of names) {
    await host.getByPlaceholder('Имя участника').fill(name)
    await button(host, 'Добавить').click()
    await host.locator('.prep-person').getByText(name, { exact: true }).waitFor()
  }
  await button(host, 'Начать этап').click()
  await button(host, 'Пауза').waitFor()

  await t.test('ТВ 1280×720 и 1920×1080 сохраняет ось в игре, на паузе и в перерыве', async () => {
    const popup = host.waitForEvent('popup')
    await button(host, 'ТВ-табло').click()
    const tv = await popup
    await tv.locator('.ps-tv-overline').getByText(stageName, { exact: true }).waitFor()
    const sizes = [
      [1280, 720],
      [1920, 1080],
    ]
    const check = async (state) => {
      for (const [width, height] of sizes) {
        await tv.setViewportSize({ width, height })
        await tvLayout(tv, width, height, state)
      }
    }

    await tv.locator('.ps-tv-label').getByText('До конца уровня', { exact: true }).waitFor()
    await check('Уровень с длинным названием этапа')

    await button(host, 'Пауза').click()
    await tv.getByText('Пауза', { exact: true }).waitFor()
    await check('Пауза')

    await button(host, 'Следующий интервал').click()
    await tv.getByText('Перерыв', { exact: true }).waitFor()
    await tv.getByText('Следующий уровень 2', { exact: true }).waitFor()
    await tv.locator('.ps-tv-blinds').getByText('100 / 200', { exact: true }).waitFor()
    await tv.locator('.ps-tv-footer').getByText('Период ребаев окончен', { exact: true }).waitFor()
    await check('Перерыв на паузе после отметки для ребаев')

    await button(host, 'Продолжить').click()
    await tv.getByText('До продолжения', { exact: true }).waitFor()
    await check('Отсчёт перерыва')

    await button(host, 'Следующий интервал').click()
    await tv.getByText('Уровень 2', { exact: true }).waitFor()
    await tv.locator('.ps-tv-footer').getByText('Период ребаев окончен', { exact: true }).waitFor()
    await check('Игровой уровень после отметки для ребаев')
  })

  await t.test('Пульт 375×667 оставляет банк видимым и записывает ребай последнему игроку', async () => {
    await button(host, 'Пульт').click()
    await button(host, 'Создать ссылку').click()
    const link = host.getByLabel('Ссылка на пульт', { exact: true })
    await link.waitFor()
    const phone = await mobile.newPage()
    // Let SQLite commit a purchase, then deliberately lose its acknowledgement.
    let drop = false
    let lookups = 0
    await phone.routeWebSocket('**/socket', (client) => {
      const server = client.connectToServer()
      client.onMessage((raw) => {
        if (JSON.parse(raw.toString()).type === 'command.status') lookups++
        server.send(raw)
      })
      server.onMessage((raw) => {
        const message = JSON.parse(raw.toString())
        if (drop && message.type === 'applied') {
          drop = false
          client.close()
          server.close()
        } else client.send(raw)
      })
    })
    await phone.goto(await link.inputValue())
    const roster = phone.getByRole('list', { name: '' }).filter({ has: button(phone, `Ребай · ${names.at(-1)}`) })
    await roster.waitFor()
    await fontsReady(phone)
    assert.equal(await roster.getByRole('listitem').count(), names.length)
    const panel = phone.locator('.ps-remote-top')
    const bank = phone.locator('.ps-remote-bank')
    const panelBox = await bounds(panel)
    const visible = await roster.getByRole('listitem').evaluateAll(
      (rows, top) =>
        rows.filter((row) => {
          const rect = row.getBoundingClientRect()
          return rect.top >= top - 1 && rect.bottom <= window.innerHeight + 1
        }).length,
      panelBox.y + panelBox.height,
    )
    assert.ok(visible >= 4, `Expected four unoccluded player rows at 375×667, got ${visible}`)
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 375)

    for (const target of [
      button(phone, 'Пауза'),
      button(phone, `Ребай · ${names.at(-1)}`),
      button(phone, `Действия · ${names.at(-1)}`),
    ]) {
      const rect = await bounds(target)
      assert.ok(
        rect.width >= 44 && rect.height >= 44,
        `Touch target must be at least 44×44: ${JSON.stringify(rect)}`,
      )
    }
    const last = button(phone, `Ребай · ${names.at(-1)}`)
    await last.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    const position = await bounds(bank)
    assert.ok(
      position.y >= 0 && position.y + position.height <= 667,
      'Bank must stay visible after scrolling to the last player',
    )
    await last.tap()
    await bank.getByText(/^3\s*300\s*₽$/).waitFor()
    await phone
      .getByRole('status')
      .getByText(/Анна.*300/)
      .waitFor()
    drop = true
    await button(phone, 'Ребай · Иван').tap()
    await phone.getByText('Нет связи', { exact: true }).waitFor()
    await button(phone, 'Пауза').tap()
    await phone.getByText('Идёт игра', { exact: true }).waitFor()
    await phone
      .getByRole('status')
      .getByText(/Иван.*300/)
      .waitFor()
    assert.equal(lookups, 1)
    await bank.getByText(/^3\s*600\s*₽$/).waitFor()
    await button(host, 'Игры').click()
    await button(host, 'Продолжить').click()
    await button(host, 'Пауза').waitFor()
    await host
      .locator('.ps-bank')
      .getByText(/^3\s*600\s*₽$/)
      .waitFor()
  })
  assert.deepEqual(errors, [], 'Browser pages must render without uncaught errors')
})
