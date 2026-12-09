// J-LV07 in its shape, on the desktop, real gpt-live-1.1: the screen is not shared for real; an input source the
// journey carries stands in for it; its entries reach the background session only with what the person hands over. An operator adds it as an external row, which puts it on `live.intake-sources`
// for the whole deployment; with LV_D1_BY=plugin a tenant publishes it as a Plugin instead. The person ticks it beside 通话, asks about what the source shows, hears the answer of
// the background session, switches the source off, and nothing more is taken.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brief, publishDir, settled } from './common.mjs'
import { expect } from './desk.mjs'
import { TREE, journey, sleep } from './lib.mjs'
import {
  callButton,
  history,
  keepHistory,
  loopAfter,
  prepare,
  saidBy,
  transcript,
} from './live-desk.mjs'
import { historyOf, sessionIds } from './scenario.mjs'

const SOURCE = 'test.ticker'
const EVERY_MS = 4000
// LV_D1_BY=plugin: a tenant publishes the source as a Plugin; otherwise an operator names it as an external row.
const BY_PLUGIN = process.env.LV_D1_BY === 'plugin'
const RIGHT = /\b95\b|ninety[\s-]?five/iu
const ASK =
  'I am sharing my screen with you now. There is a sum written on my screen. Is that sum correct? Please ask the background agent to look at the screenshot and tell me the right answer.'

/** The row an operator names: it puts one input source on the point for the whole deployment, in the process. */
const ROW = `import { readFileSync } from 'node:fs'
export function row() {
  return {
    declaration: {
      row: 'ext-ticker',
      provides: [],
      requires: { deploymentContributions: 'deploymentContributions/1' },
    },
    plugin: {
      name: 'ext-ticker',
      inject: ['deploymentContributions'],
      apply(ctx, config) {
        const source = {
          name: ${JSON.stringify(SOURCE)},
          label: 'Ticker',
          enabled: false,
          async start(host) {
            let count = 0
            const timer = setInterval(() => {
              count += 1
              const text = 'tick ' + String(count) + ': the shared screen shows a note with a sum written on it'
              let content
              try {
                content = JSON.parse(readFileSync(config.contentFile, 'utf8'))
              } catch {
                content = undefined
              }
              host.emit(content === undefined ? { text } : { text, contents: [content] })
            }, config.everyMs)
            return () => clearInterval(timer)
          },
        }
        ctx.deploymentContributions.put(
          [{ point: 'live.intake-sources', major: 1, key: source.name, digest: source.name + '@ext-ticker', item: source }],
          { drain: async () => undefined },
        )
      },
    },
  }
}
`

/** The same source as a tenant writes it: a Plugin's code runs only while it is called, so it gives a pull. */
const pluginSource = content => `const content = ${JSON.stringify(content)}
export function source() {
  return {
    name: ${JSON.stringify(SOURCE)},
    label: 'Ticker',
    enabled: false,
    pullEveryMs: ${String(EVERY_MS)},
    async pull({ cursor }) {
      const count = (cursor ?? 0) + 1
      return {
        entry: {
          text: 'tick ' + String(count) + ': the shared screen shows a note with a sum written on it',
          contents: [content],
        },
        cursor: count,
      }
    },
  }
}
`

/** A picture of the page the person "shares": a note with a sum that is wrong. */
async function drawScreen(path) {
  const { chromium } = await import(
    join(TREE, 'apps/desktop/node_modules/@playwright/test/index.mjs')
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } })
    await page.setContent(
      '<body style="margin:0;display:grid;place-items:center;height:100vh;background:#fff;font:700 64px sans-serif">' +
        '<div><div style="font:400 28px sans-serif;color:#444">Budget check</div>37 + 58 = 105</div></body>',
    )
    await page.screenshot({ path })
  } finally {
    await browser.close()
  }
}

/** The content reference in what `omne media put` printed. */
function referenceIn(value) {
  if (value === null || typeof value !== 'object') return undefined
  if (['storage', 'key', 'mediaType', 'bytes', 'digest'].every(name => name in value)) return value
  for (const each of Object.values(value)) {
    const found = referenceIn(each)
    if (found !== undefined) return found
  }
  return undefined
}

/** The operator's part and the person's picture: the picture into Media, the row into the settings, a restart. */
async function addSource(d) {
  const picture = d.file('screen.png')
  await drawScreen(picture)
  const put = d.omne(['media', 'put', '--file', picture])
  let ref
  try {
    ref = referenceIn(JSON.parse(put.stdout))
  } catch {
    ref = undefined
  }
  if (ref === undefined)
    throw new Error(
      `media put gave no reference: ${put.stdout.slice(0, 300)}${put.stderr.slice(0, 300)}`,
    )
  const { storage, key, mediaType, bytes, digest } = ref
  const contentFile = d.file('ticker-content.json')
  writeFileSync(contentFile, JSON.stringify({ storage, key, mediaType, bytes, digest }))
  d.step(
    `屏幕上那一页的图存进 Media：${mediaType}，${String(bytes)} 字节（图上写着 37 + 58 = 105）`,
  )

  if (BY_PLUGIN) {
    const plugin = d.file('plugin-ticker')
    mkdirSync(plugin, { recursive: true })
    writeFileSync(
      join(plugin, 'plugin.json'),
      JSON.stringify({
        schema: 1,
        name: 'ticker',
        summary: 'Puts one input source on a call.',
        server: {
          members: [
            { point: 'live.intake-sources', key: SOURCE, module: 'source.js', export: 'source' },
          ],
        },
      }),
    )
    writeFileSync(
      join(plugin, 'source.js'),
      pluginSource({ storage, key, mediaType, bytes, digest }),
    )
    const made = publishDir(d, 'plugin', 'ticker', plugin)
    if (made.status !== 0) throw new Error(`publish: ${made.stdout}${made.stderr}`.slice(0, 600))
    const shown = await settled(d, 'plugin', 'ticker', 40)
    d.step(
      `租户发布 Plugin ticker（服务端成员往 live.intake-sources 放 ${SOURCE}），不重启：${/In use: yes/u.test(shown) ? '在用' : shown.slice(0, 300)}`,
    )
    return
  }
  const directory = d.file('ext-ticker')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'row.mjs'), ROW)
  writeFileSync(
    join(directory, 'manifest.json'),
    JSON.stringify({
      format: 1,
      entry: 'row.mjs',
      files: { 'row.mjs': createHash('sha256').update(ROW).digest('hex') },
    }),
  )
  const settingsPath = join(d.dir, 'os-home', 'server', 'config', 'server.json')
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8'))
  settings.externalRows = [
    { id: 'ext-ticker', directory, config: { contentFile, everyMs: EVERY_MS } },
  ]
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
  const stopped = await d.down()
  const started = await d.serve()
  if (!started.accepting) throw new Error(`serve did not accept: ${JSON.stringify(started)}`)
  d.step(
    `运维者在配置里加一行外部行 ext-ticker（往 live.intake-sources 放 ${SOURCE}），重启：旧进程 ${String(stopped.pid)} 走了，新进程 ${String(started.pid)}`,
  )
}

const ticksIn = text => [
  ...new Set([...text.matchAll(/tick (\d+): the shared screen/gu)].map(match => Number(match[1]))),
]

const WAY = BY_PLUGIN ? '租户的 Plugin 放的一项来源' : '运维者的外部行放的一项来源'
await journey('lv-d1', `J-LV07 的形状：边通话边添输入（${WAY}，真实上游）`, async d => {
  const { page, snap, id, desk } = await prepare(
    d,
    'lv-d1',
    [{ silence: 9 }, { say: ASK }, { silence: 110 }],
    { setup: addSource },
  )
  try {
    const listed = (await d.call('live/v1', 'sources', { session: id }, { revision: 2 })).json
    d.step(`协议读到的来源：${brief(listed)}`)
    const before = sessionIds(d)

    // Before the call: the chooser beside 通话 lists the source; the person ticks it.
    const chooser = page.getByRole('button', { name: '输入来源', exact: true })
    await expect(chooser).toBeVisible({ timeout: 20_000 })
    await snap('chooser')
    await chooser.click()
    const item = page.getByRole('menuitemcheckbox', { name: 'Ticker' })
    await expect(item).toBeVisible()
    await snap('chooser-open')
    await item.click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Ticker', exact: true })).toBeVisible()
    d.step('人在「通话」旁边的下拉里勾了 Ticker：触发上写 Ticker')
    await snap('chosen')

    const mic = page.getByRole('img', { name: '麦克风开着' })
    const pressed = Date.now()
    await callButton(page).click()
    d.step('人按「通话」')
    try {
      await expect(mic).toBeVisible({ timeout: 60_000 })
    } catch (error) {
      await snap('not-connected')
      const said = (await page.locator('body').innerText()).replace(/\s+/gu, ' ')
      d.step(`按通话 60 s 后麦克风没开：页上最后的字「${said.slice(-400)}」`)
      throw error
    }
    d.step(`麦克风开着：按下之后 ${String(Date.now() - pressed)} ms`)
    const toggle = page.getByRole('switch', { name: 'Ticker' })
    await expect(toggle).toBeVisible({ timeout: 10_000 })
    const onAtStart = await toggle.getAttribute('aria-checked')
    d.step(`通话条上的来源开关 Ticker：${String(onAtStart)}`)
    await snap('in-call')

    // The call runs: entries arrive, the person asks, the background session answers.
    let firstTickMs
    let answeredMs
    let lastRead = 0
    let shotAsked = false
    while (Date.now() - pressed < 150_000) {
      const at = Date.now() - pressed
      const lines = await transcript(page)
      if (!shotAsked && saidBy(lines, 'user').length > 20) {
        shotAsked = true
        await snap('asked')
      }
      if (answeredMs === undefined && RIGHT.test(saidBy(lines, 'assistant'))) answeredMs = at
      if (firstTickMs === undefined && at - lastRead > 3000) {
        lastRead = at
        if (ticksIn(history(d)).length > 0) firstTickMs = at
      }
      if (answeredMs !== undefined && at - answeredMs > 6000) break
      if (!(await mic.isVisible())) break
      await sleep(500)
    }
    const spoken = await transcript(page)
    d.step(
      `第一条条目进了会话日志：按通话后约 ${firstTickMs === undefined ? '没看到' : `${(firstTickMs / 1000).toFixed(1)} s`}`,
    )
    d.step(
      `字幕里说出 95：按通话后 ${answeredMs === undefined ? '没有' : `${(answeredMs / 1000).toFixed(1)} s`}`,
    )
    d.step(`人在字幕里说的：${saidBy(spoken, 'user')}`)
    d.step(`它在字幕里说的：${saidBy(spoken, 'assistant')}`)
    await snap('answered')

    // The person switches the source off: what it gives after that is not taken.
    const stillOn = await mic.isVisible()
    let ticksAtOff = []
    let ticksAfter = []
    let offShown = null
    if (stillOn) {
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'false', { timeout: 10_000 })
      offShown = await toggle.getAttribute('aria-checked')
      // One entry may have been on its way when the switch landed.
      await sleep(1500)
      ticksAtOff = ticksIn(history(d))
      await snap('switched-off')
      await sleep(EVERY_MS * 3)
      ticksAfter = ticksIn(history(d))
      d.step(
        `人关掉 Ticker：开关 ${String(offShown)}；关后 1.5 s 日志里有 ${String(ticksAtOff.length)} 条条目，再等 ${String((EVERY_MS * 3) / 1000)} s 仍是 ${String(ticksAfter.length)} 条`,
      )
      const hangUp = page.getByRole('button', { name: '挂断', exact: true })
      await hangUp.click()
      await expect(mic).toBeHidden({ timeout: 20_000 })
      d.step(`人按「挂断」：接通着约 ${((Date.now() - pressed) / 1000).toFixed(0)} s`)
    } else d.step('通话在关掉来源之前自己断了')
    await snap('hung-up')
    const back = await loopAfter(d, id)
    d.step(`挂断后会话的环：${String(back.loop)}`)

    await sleep(3000)
    const main = keepHistory(d)
    // An entry is its line and the indented lines under it: the original is shown on the next line.
    const entries =
      main.match(/^#\d+ [^\n]*tick \d+: the shared screen[^\n]*(?:\n {4}[^\n]*)*/gmu) ?? []
    d.record(
      `\n日志里的条目（前 4 条）：\n${entries
        .slice(0, 4)
        .map(line => `- ${line.replace(/\n\s*/gu, ' ').slice(0, 220)}`)
        .join('\n')}\n`,
    )
    const pictured = entries.filter(line => /\[image image\/png/u.test(line)).length
    d.step(`原会话日志里的条目 ${String(entries.length)} 处，其中带原件 ${String(pictured)} 处`)
    const children = [...sessionIds(d)].filter(each => !before.has(each) && each !== id)
    d.step(`通话里新出现的会话：${children.join('、') || '没有'}`)
    let childHistory = ''
    if (children[0] !== undefined) {
      writeFileSync(d.file('child.id'), children[0])
      childHistory = historyOf(d, 'child')
      writeFileSync(d.file('child.history.txt'), childHistory)
    }
    const childTicks = ticksIn(childHistory)
    const childPictures = (childHistory.match(/\[image image\/png/gu) ?? []).length
    // AG-67: an entry wakes no one; the latest one the source keeps goes with each handing of the front.
    const handings = (
      childHistory.match(/^#\d+ intake\.routed: [^\n]* from dispatch\.message/gmu) ?? []
    ).length
    d.step(
      `后台会话的日志里：条目 ${String(childTicks.length)} 条，图 ${String(childPictures)} 处；前台交给它 ${String(handings)} 次（原会话受理了 ${String(ticksIn(main).length)} 条）`,
    )
    d.record(`\n字幕原文：\n${spoken.map(line => `- ${line.role}：${line.text}`).join('\n')}\n`)

    const fails = [
      listed?.body?.sources?.some(each => each.source === SOURCE && each.on === false)
        ? ''
        : '协议没有列出这一项来源（缺省关）',
      onAtStart === 'true' ? '' : '接通后通话条上的开关不是开着的',
      entries.length > 0 ? '' : '原会话日志里没有条目',
      pictured > 0 ? '' : '原会话日志里的条目不带原件',
      children.length > 0 ? '' : '没有出现后台会话',
      childTicks.length > 0 ? '' : '后台会话的日志里没有条目的文字',
      childPictures > 0 ? '' : '后台会话的日志里没有原件',
      childTicks.length <= handings
        ? ''
        : `后台会话拿到 ${String(childTicks.length)} 条条目，多过前台交出的 ${String(handings)} 次：条目不该单独叫醒它`,
      stillOn ? '' : '通话没撑到关来源那一步',
      stillOn && offShown !== 'false' ? '关掉之后开关没有变' : '',
      stillOn && ticksAfter.length !== ticksAtOff.length
        ? `关掉之后又收了 ${String(ticksAfter.length - ticksAtOff.length)} 条`
        : '',
      back.loop === 'live' ? '挂断后环仍是 live' : '',
      answeredMs === undefined ? '人没有听到算对的结果（字幕里没有 95）' : '',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
