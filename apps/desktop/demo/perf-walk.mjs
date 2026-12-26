import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  devtools,
  evaluate,
  screenshot,
  startChrome,
  startStack,
  stopChrome,
} from './walk-support.mjs'

const USAGE = `usage: node apps/desktop/demo/perf-walk.mjs [options]

Measures what the page costs the browser, one page build against another, on one server and one Chromium: how much
the page downloads before it can draw, then the main thread's work, layouts, style recalculations, long tasks and
frames of each scene. The builds take turns, round after round, so a busy machine slows both alike. Counts (layouts,
recalculations, nodes, frames, bytes) are what to compare first; times only on a quiet machine.

  --page <name=dir>    a built page (dist/release/page of some checkout); give it once per build, the first is the base
  --rounds <n>         rounds per build (default 3)
  --turns <n>          turns in the long conversation (default 24)
  --scenes <a,b>       only these: gate, app, conversation, streaming, pages (gate and app always come first)
  --out <file>         where the numbers go as JSON (default perf-walk.json in a temporary folder)

Needs \`pnpm run build\` in apps/desktop and apps/harness-server first.`

const args = process.argv.slice(2)
const all = name => args.flatMap((arg, at) => (arg === name ? [args[at + 1]] : []))
const one = (name, fallback) => all(name)[0] ?? fallback
const print = line => process.stdout.write(`${line}\n`)
const builds = all('--page').map(text => {
  const at = text.indexOf('=')
  return { name: text.slice(0, at), dir: resolve(text.slice(at + 1)) }
})
if (args.includes('--help') || builds.length === 0) {
  print(USAGE)
  process.exit(args.includes('--help') ? 0 : 2)
}
const rounds = Number(one('--rounds', '3'))
const turns = Number(one('--turns', '24'))
const wanted = one('--scenes', 'gate,app,conversation,streaming,pages').split(',')
const ACCOUNT = { loginIdentifier: 'perf', credential: 'perf-walk-pw-7a10' }
const STREAM_ASK = '慢慢写一份很长的迁移说明'
const LONG_ANSWER = [
  '## 迁移说明',
  '读它的有三处，其中一处要你先点头。',
  '| 谁在读 | 改什么 | 要不要你定 |\n| --- | --- | --- |\n| 启动脚本 | 换读取的函数 | 不用 |\n| 线上部署 | 密钥要重新填一次 | 要 |',
  '```ts\nexport const read = (path: string) => parse(readFileSync(path, "utf8"))\n```',
  '1. 先读出旧文件里的每一项；\n2. 逐项写进新文件；\n3. 核对一遍，删掉旧文件。',
].join('\n\n')
const STREAMED = Array.from(
  { length: 24 },
  (_, i) => `第 ${i + 1} 段：先读出旧文件里的每一项，再按新的名字写进新文件，最后核对一遍。\n\n`,
)

const piece = (asked, content) =>
  `data: ${JSON.stringify({ model: asked.model, provider: 'OpenAI', choices: [{ delta: { content } }] })}\n\n`
const END = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
function answer({ asked }) {
  const said = asked.by('person').at(-1)?.text ?? ''
  const text = said.includes(STREAM_ASK)
    ? STREAMED.map(content => piece(asked, content)).join('')
    : piece(asked, LONG_ANSWER)
  return { status: 200, contentType: 'text/event-stream', body: text + END }
}

/** Bytes a build makes the browser fetch before it draws, and all it ships. */
function weigh(dir) {
  const size = file => {
    const content = readFileSync(join(dir, file))
    return { raw: content.length, gzip: gzipSync(content).length }
  }
  const add = files =>
    files.map(size).reduce((a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip }), {
      raw: 0,
      gzip: 0,
    })
  const html = readFileSync(join(dir, 'index.html'), 'utf8')
  const first = [...html.matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g)].map(match => match[1])
  const shipped = readdirSync(join(dir, 'assets')).map(name => `assets/${name}`)
  return {
    firstScripts: add(first.filter(file => file.endsWith('.js'))),
    firstStyles: add(first.filter(file => file.endsWith('.css'))),
    allScripts: add(shipped.filter(file => file.endsWith('.js'))),
  }
}

const PROBE = `(() => {
  const probe = { frames: 0, longest: 0, blocked: 0, input: null, worstInput: 0 }
  window.__perf = probe
  const own = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = callback => own(at => { probe.frames += 1; callback(at) })
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      probe.longest = Math.max(probe.longest, entry.duration)
      probe.blocked += Math.max(0, entry.duration - 50)
    }
  }).observe({ type: 'longtask', buffered: true })
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) probe.worstInput = Math.max(probe.worstInput, entry.duration)
  }).observe({ type: 'event', buffered: true, durationThreshold: 16 })
  const look = () => {
    if (document.querySelector('input[name=loginIdentifier], .shell-sidebar')) probe.input = performance.now()
    else own(look)
  }
  own(look)
})()`

const HELPERS = `
  const sleep = ms => new Promise(done => setTimeout(done, ms))
  const wait = async (what, find) => {
    for (let i = 0; i < 4800; i += 1) { const found = find(); if (found) return found; await sleep(25) }
    throw new Error('timed out waiting for ' + what)
  }
  const byText = (selector, text) => [...document.querySelectorAll(selector)].find(element =>
    element.textContent.trim() === text || element.getAttribute('aria-label') === text)
  const fill = (element, text) => {
    if (element.isContentEditable) {
      element.focus()
      document.getSelection().selectAllChildren(element)
      return void document.execCommand('insertText', false, text)
    }
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const press = async (selector, text) => (await wait('an enabled ' + text, () => {
    const found = byText(selector, text)
    return found && !found.disabled ? found : undefined
  })).click()
  const composer = () => wait('the composer', () => document.querySelector('[role=combobox][aria-label="输入消息"]'))
  const page = () => document.querySelector('section[data-page=conversation]:not([hidden])')
  const newSession = async () => {
    for (let tries = 0; tries < 8; tries += 1) {
      await press('button', '新建会话')
      await sleep(100)
      await wait('the new session settled', () => byText('button', '新建会话')?.disabled === false)
      if (document.querySelector('[role=combobox][aria-label="输入消息"]')) return
      await sleep(3000)
    }
    throw new Error('no session could be made')
  }
  const say = async text => {
    fill(await composer(), text)
    await press('button[type=submit]', '发送')
  }
  const goTo = async title => (await wait('the page ' + title, () =>
    [...document.querySelectorAll('.shell-nav-link, [data-nav-page]')].find(item => item.textContent.trim().startsWith(title)))).click()
  const openSession = async title => (await wait('the session ' + title, () =>
    [...document.querySelectorAll('.omne-session-item')].find(item => item.textContent.includes(title)))).click()
`
const run = (browser, body) => evaluate(browser, `(async () => { ${HELPERS}\n${body} })()`)

const COUNTERS = {
  layouts: 'LayoutCount',
  styles: 'RecalcStyleCount',
  taskMs: 'TaskDuration',
  scriptMs: 'ScriptDuration',
  layoutMs: 'LayoutDuration',
}
async function read(browser) {
  const { metrics } = await browser.send('Performance.getMetrics')
  const byName = new Map(metrics.map(metric => [metric.name, metric.value]))
  const probe = await evaluate(browser, 'window.__perf')
  return { byName, probe }
}

/** What the page did from before to after \`act\`; frames are the ones a script asked for. */
async function measure(browser, act) {
  await evaluate(
    browser,
    'window.__perf.longest = 0; window.__perf.blocked = 0; window.__perf.worstInput = 0',
  )
  const before = await read(browser)
  const extra = await act()
  const after = await read(browser)
  const out = { frames: after.probe.frames - before.probe.frames, longest: after.probe.longest }
  for (const [key, name] of Object.entries(COUNTERS)) {
    const change = after.byName.get(name) - before.byName.get(name)
    out[key] = key.endsWith('Ms') ? change * 1000 : change
  }
  out.worstInput = after.probe.worstInput
  out.nodes = after.byName.get('Nodes')
  return { ...out, ...extra }
}

const pause = ms => new Promise(done => setTimeout(done, ms))
async function open(browser, url) {
  const loaded = new Promise(done => {
    const off = browser.on('Page.loadEventFired', () => {
      off()
      done()
    })
  })
  await browser.send('Page.navigate', { url })
  await loaded
  await run(browser, `await wait('the page to be usable', () => window.__perf.input !== null)`)
}

async function seed(browser, origin) {
  await open(browser, origin)
  await run(
    browser,
    `await press('button', '第一次使用')
     fill(document.querySelector('input[name=loginIdentifier]'), ${JSON.stringify(ACCOUNT.loginIdentifier)})
     fill(document.querySelector('input[name=credential]'), ${JSON.stringify(ACCOUNT.credential)})
     await press('button[type=submit]', '注册并登录')
     await wait('the sidebar', () => document.querySelector('.shell-sidebar'))
     await newSession()`,
  )
  for (let turn = 1; turn <= turns; turn += 1)
    await run(
      browser,
      `const before = (page()?.innerText.match(/删掉旧文件/g) ?? []).length
       await say('长会话的第 ${turn} 句：把配置搬过去')
       await wait('answer ${turn}', () => page().innerText.includes('第 ${turn} 句') &&
         document.querySelector('button[aria-label^="停止"]') === null &&
         page().innerText.lastIndexOf('删掉旧文件') > page().innerText.lastIndexOf('第 ${turn} 句'))`,
    )
  await run(browser, `await newSession(); await sleep(300)`)
}

const SCENES = {
  async gate({ browser, origin }) {
    await browser.send('Network.clearBrowserCookies')
    await open(browser, origin)
    const usable = await evaluate(browser, 'window.__perf.input')
    const opening = await measure(browser, async () => {
      await run(
        browser,
        `const field = document.querySelector('input[name=loginIdentifier]'); field.focus(); await sleep(11000)`,
      )
      return { usableMs: usable }
    })
    return { 'gate opening': opening, 'gate at rest': await measure(browser, () => pause(3000)) }
  },
  async app({ browser, origin }) {
    await run(
      browser,
      `await press('button', '登录')
       fill(document.querySelector('input[name=loginIdentifier]'), ${JSON.stringify(ACCOUNT.loginIdentifier)})
       fill(document.querySelector('input[name=credential]'), ${JSON.stringify(ACCOUNT.credential)})
       await press('button[type=submit]', '登录')
       await wait('the sidebar', () => document.querySelector('.shell-sidebar'))`,
    )
    await pause(1500)
    await open(browser, origin)
    const usable = await evaluate(browser, 'window.__perf.input')
    return {
      'app start': await measure(browser, async () => {
        await pause(3000)
        return { usableMs: usable }
      }),
    }
  },
  async conversation({ browser }) {
    const opened = await measure(browser, async () => {
      const drawnMs = await run(
        browser,
        `const from = performance.now()
         await openSession('长会话')
         await wait('the last turn', () => page()?.innerText.includes('第 ${turns} 句'))
         const drawn = performance.now() - from
         await sleep(2500)
         return drawn`,
      )
      return { drawnMs }
    })
    const typing = await measure(browser, async () => {
      await run(browser, `(await composer()).focus()`)
      for (let i = 0; i < 40; i += 1) {
        await browser.send('Input.insertText', { text: '字' })
        await pause(30)
      }
      await run(browser, `fill(await composer(), '')`)
    })
    const scrolling = await measure(browser, async () => {
      for (let i = 0; i < 30; i += 1) {
        await browser.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: 800,
          y: 400,
          deltaX: 0,
          deltaY: i < 15 ? -400 : 400,
        })
        await pause(33)
      }
    })
    const rest = await measure(browser, () => pause(3000))
    return {
      'conversation open': opened,
      'conversation typing': typing,
      'conversation scrolling': scrolling,
      'conversation at rest': rest,
    }
  },
  async streaming({ browser }) {
    await run(browser, `await newSession(); await sleep(1500)`)
    return {
      'reply streaming': await measure(browser, async () => {
        const writtenMs = await run(
          browser,
          `const from = performance.now()
           await say(${JSON.stringify(STREAM_ASK)})
           await wait('the last paragraph', () => page().innerText.includes('第 ${STREAMED.length} 段') &&
             document.querySelector('button[aria-label^="停止"]') === null)
           const written = performance.now() - from
           await sleep(1500)
           return written`,
        )
        return { writtenMs }
      }),
    }
  },
  async pages({ browser }) {
    const out = {}
    for (const title of ['待你决定', '通知', '日程', '资产', '设置', '用量'])
      out[`page ${title}`] = await measure(browser, () =>
        run(browser, `await goTo('${title}'); await sleep(1800)`),
      )
    out['usage range change'] = await measure(browser, () =>
      run(browser, `await press('button', '30 天'); await sleep(1800)`),
    )
    out['usage at rest'] = await measure(browser, () => pause(3000))
    return out
  },
}

const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]
const show = value =>
  value === undefined ? '—' : value >= 100 ? value.toFixed(0) : value.toFixed(1)

async function main() {
  const folder = mkdtempSync(join(tmpdir(), 'perf-walk-'))
  const served = join(folder, 'page')
  const serve = build => {
    rmSync(served, { force: true })
    symlinkSync(build.dir, served)
  }
  serve(builds[0])
  const stack = await startStack({ answer, pageRoot: served })
  const profile = mkdtempSync(join(tmpdir(), 'perf-walk-chrome-'))
  let chrome
  let browser
  try {
    chrome = await startChrome(profile)
    browser = await devtools(chrome.port)
    for (const domain of ['Page', 'Performance', 'Network']) await browser.send(`${domain}.enable`)
    await browser.send('Network.setCacheDisabled', { cacheDisabled: true })
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE })
    await seed(browser, stack.origin)
    print(`seeded ${turns} turns`)
    const seen = Object.fromEntries(builds.map(build => [build.name, {}]))
    for (let round = 0; round < rounds; round += 1)
      for (const build of round % 2 === 0 ? builds : builds.toReversed()) {
        serve(build)
        for (const [title, scene] of Object.entries(SCENES)) {
          if (title !== 'gate' && title !== 'app' && !wanted.includes(title)) continue
          for (const [name, numbers] of Object.entries(
            await scene({ browser, origin: stack.origin }),
          ))
            (seen[build.name][name] ??= []).push(numbers)
        }
        print(`round ${round + 1} ${build.name}`)
      }
    const bytes = Object.fromEntries(builds.map(build => [build.name, weigh(build.dir)]))
    const file = resolve(one('--out', join(tmpdir(), 'perf-walk.json')))
    writeFileSync(file, `${JSON.stringify({ rounds, turns, bytes, seen }, null, 2)}\n`)
    for (const [kind] of Object.entries(bytes[builds[0].name]))
      print(
        `${kind.padEnd(24)} ${builds.map(({ name }) => `${name} ${(bytes[name][kind].raw / 1024).toFixed(1)} KiB, gzip ${(bytes[name][kind].gzip / 1024).toFixed(1)}`).join('  |  ')}`,
      )
    for (const scene of Object.keys(seen[builds[0].name])) {
      print(scene)
      for (const key of Object.keys(seen[builds[0].name][scene][0]))
        print(
          `  ${key.padEnd(12)} ${builds.map(({ name }) => `${name} ${show(median(seen[name][scene].map(numbers => numbers[key])))}`).join('  |  ')}`,
        )
    }
    print(`numbers: ${file}`)
  } catch (failure) {
    print(`failed: ${failure instanceof Error ? failure.message : String(failure)}`)
    writeFileSync(join(tmpdir(), 'perf-walk-server.log'), stack.server.stderr())
    const shot = join(tmpdir(), 'perf-walk-failed.png')
    if (browser !== undefined)
      await screenshot(browser, shot).then(
        () => print(shot),
        () => {},
      )
    process.exitCode = 1
  } finally {
    browser?.close()
    stopChrome(chrome)
    await stack.stop()
    rmSync(profile, { recursive: true, force: true })
    rmSync(folder, { recursive: true, force: true })
  }
}

await main()
process.exit(process.exitCode ?? 0)
