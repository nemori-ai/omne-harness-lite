import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build } from 'vite'
import { createClient } from '@omne-harness/sdk/core'
import { domainProtocols } from '../dist/shared/protocols.js'
import {
  devtools,
  evaluate,
  record,
  screenshot,
  startChrome,
  startStack,
  stopChrome,
} from './walk-support.mjs'
import { SERIES } from './visual-series.mjs'
import { raisedEdges } from '../tests/support/raised-edges.ts'
import { LINEMAP_FIT, MOTION_READ, MOTION_START, judgeMotion } from './loop-checks.mjs'

const USAGE = `usage: node apps/desktop/demo/visual-walk.mjs [options]

The acceptance walk of the page's look: a server on a fresh state directory with a scripted model, the standalone
forwarding process and a headless Chromium; it seeds the acceptance data, then shoots every scene in every theme,
window and size asked for, named <scene>-<theme>-<width>[-<size>].png. A scene that means something only in some
windows says which; in the others it prints SKIP <scene> <width>. Each shot prints how far the page scrolls
sideways; the specimen scene prints the page policy violations it saw. After every shot the walk checks that no
raised control is cut, with its shadow and ring room, by an ancestor that clips it (FE-I37). The candidates are the
shown elements with data-control, and besides them a segmented control's track and its raised segment (the thumb,
which has no data-control); a candidate is raised when a border, an inset line or an outer shadow draws.
raised-edges.json in the shots folder lists, per shot, the cuts and every raised control with its box, the last line
of the log counts the cuts, and any cut fails the walk. The scenes that end the login (A2-expired) or stop the walk's
own server (A7-disconnected) run after the other signed-in scenes, the server one last. A scene drawn on the
specimen page from card data needs no acceptance data: when only such scenes are asked for, the walk neither signs in
nor seeds. Two scenes start their own
conversation: B2-working, where the scripted model holds its reply halfway until the scene ends, and B9-background,
whose call runs in the background until the walk's server stops. The line map's scenes (B10 to B17) measure every
line map on each shot and print FIT <shot> <problems>; B17 reads its two motions frame by frame and prints MOTION
lines (loop-checks.mjs). Any problem fails the walk.

  --shots <dir>        where the pictures go (a fresh temporary folder by default)
  --scenes <a,b>       only these scenes (by id); --list prints them, ※ marks the ones the acceptance asks
                       to see in every size
  --themes <a,b>       light,dark (default both)
  --widths <a,b>       1440x900,1100x760,720x480 (default 1440x900,1100x760)
  --sizes <a,b>        medium,small,large,reading: the sizes besides medium, for every scene (default none)
  --scale <n>          device pixels per CSS pixel (default 1)
  --series <a,b>       record these frame series instead of the scenes, once per theme (--list prints them);
                       the ink series each run on a fresh specimen page, the app series in the app, signed in
  --reduced            emulate prefers-reduced-motion: reduce for everything shot or recorded

Needs \`pnpm run build\` in apps/desktop and apps/harness-server first. The specimen page (demo/specimen/) is built
with vite into a temporary folder for the walk and served under /specimen/; it never goes into dist/release/page. Chromium:
OMNE_WALK_CHROME, a Playwright chrome-headless-shell, or Google Chrome on macOS, always on a fresh profile.`

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(name)
  return at < 0 ? fallback : args[at + 1]
}
const list = (name, fallback) =>
  option(name, fallback)
    .split(',')
    .map(item => item.trim())
    .filter(item => item !== '')
if (args.includes('--help')) {
  process.stdout.write(`${USAGE}\n`)
  process.exit(0)
}

const print = line => process.stdout.write(`${line}\n`)
const shots = resolve(option('--shots', mkdtempSync(join(tmpdir(), 'visual-walk-'))))
const themes = list('--themes', 'light,dark')
const windowOf = text => {
  const [width, height = 900] = text.split('x').map(Number)
  return { name: String(width), width, height }
}
const widths = list('--widths', '1440x900,1100x760').map(windowOf)
const sizes = list('--sizes', '')
const scale = Number(option('--scale', '1'))
const reduced = args.includes('--reduced')
const ACCOUNT = { loginIdentifier: 'visual', credential: 'visual-walk-pw-3b81' }
/** A second account that never has a session: the first run of A9-first-run. */
const FIRST_RUN = { loginIdentifier: 'visual-first', credential: 'visual-walk-pw-first-7c2e' }
/** The window every scene's way in runs at: the sidebar's links are there only from 768 up. */
const WAY_IN = windowOf('1440x900')
/** How long a scene stays still after its animations ended, before the shot. */
const SETTLE_MS = 600
/**
 * The ink a journey leaves on the seat it left dries on the ink's own clock (ui-kit `WRITE.leftDry`, 2200 ms), which
 * `document.getAnimations()` does not see: after a step that can send the figure on a journey, wait it out.
 */
const INK_DRY_MS = 2400
/** What the strong notification of the told note says: the reference's sentence (07-told-home), so the two compare. */
const TOLD_TITLE = '时间到了：该给阳台的花浇水啦。'

const REPLY_MARKDOWN = [
  '## 这一轮做了什么',
  '',
  '读了三份文件，改了一处配置。要点：',
  '',
  '- 端口从 `8080` 换成 `8081`，因为 8080 被占用；',
  '- 缓存目录保留，下一次构建会快一些；',
  '- 没有动别的设置。',
  '',
  '| 项 | 之前 | 之后 |',
  '| --- | --- | --- |',
  '| 端口 | 8080 | 8081 |',
  '| 缓存 | 清除 | 保留 |',
  '',
  '```sh',
  'pnpm run dev -- --port 8081',
  '```',
].join('\n')
const ASK = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: '开发服务器用哪个端口？',
        description: '8080 被本机另一个进程占用。',
        options: [
          { label: '8081（推荐）', description: '下一个空闲的端口。' },
          { label: '3000', description: '框架的缺省端口。' },
        ],
      },
      {
        title: '新分支叫什么？',
        description: '分支放资产页的改动。',
        options: [
          { label: 'feature/assets', description: '按功能命名。' },
          { label: 'wip', description: '一个临时的短名字。' },
        ],
      },
    ],
  },
})
const ASK_THIRD = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: './dist 下的构建缓存要留着吗？',
        description: '缓存里是页面的一份旧构建。',
        options: [
          { label: '留着', description: '在它上面接着构建。' },
          { label: '清掉', description: '下一次构建会慢一些。' },
        ],
      },
    ],
  },
})
const SHELL = JSON.stringify({
  command: 'execute',
  intent: '看看走查的命令能不能跑',
  params: { script: 'echo visual-walk' },
})
/** A one-shot command whose result has some fifty lines (B4-tool-long). */
const LONG_SHELL = JSON.stringify({
  command: 'execute',
  intent: '跑一遍构建，看每个包的结果',
  params: {
    script:
      "i=1; while [ $i -le 48 ]; do printf 'build %02d/48  packages/module-%02d  ok  %d ms\\n' $i $i $((i * 37 % 400 + 120)); i=$((i + 1)); done",
  },
})
/**
 * A command the model runs in the background (B9-background): three lines of output, then it waits. It runs until the
 * walk's server stops, which closes its retention scope and stops it.
 */
const BACKGROUND_INTENT = '看着页面的构建，改了就重建'
const BACKGROUND_SHELL = JSON.stringify({
  command: 'execute',
  intent: BACKGROUND_INTENT,
  params: {
    script:
      "printf 'watching src/ for changes\\nbuilt the page in 812 ms\\nwaiting for the next change\\n'; sleep 900",
    run_in_background: true,
  },
})
/** The reply of the working turn (B2-working): the head comes at once, the tail when the scene lets it go. */
const SLOW_HEAD = [
  '## 迁移说明\n\n',
  '这一次把配置从 `config.json` 搬到 `settings.toml`，分三步做：\n\n',
  '1. 先读出旧文件里的每一项；\n',
]
const SLOW_TAIL = ['2. 再按新的名字写进新文件；\n', '3. 最后核对一遍，删掉旧文件。\n']
/** What the person says to the conversations of the B scenes; the scripted model knows each by its whole sentence. */
const REST_ASK = '把开发服务器换到一个空闲的端口'
const LONG_ASK = '跑一遍构建，把每个包的结果列出来'
const SLOW_ASK = '慢慢写一份迁移说明'
const BACKGROUND_ASK = '把页面的构建放到后台盯着'
const DISPATCH_ASK = '派一个 agent 去读一遍 README'
/** The agent sent out (B12-loop-children) knows it is one by the line its starting input carries. */
const DISPATCHED = 'Dispatching session: '
const DISPATCH = JSON.stringify({
  command: 'dispatch',
  intent: '读 README',
  params: {
    mode: 'delegate',
    agent: 'coding',
    instruction: '读一遍 README，写一句它是做什么的。（慢慢读）',
  },
})
/** An agent sent out holds its first reply halfway while its work carries this mark, until the scene lets it go. */
const SLOWLY = '（慢慢读）'
/** An agent sent out (B17-loop-motion) first says a word to the session that sent it, by this mark. */
const SAY_ASK = '派一个会先打招呼的 agent 去读 README'
const SAYS = '（先打个招呼）'
const DISPATCH_SAY = JSON.stringify({
  command: 'dispatch',
  intent: '读 README，先打个招呼',
  params: {
    mode: 'delegate',
    agent: 'coding',
    instruction: `读一遍 README，写一句它是做什么的。${SAYS}`,
  },
})
const HELLO = '我开始读 README 了，读完交回。'
const WORKFLOW_ASK = '发起一次工作流去读 README'
const WORKFLOW_QUICK_ASK = '发起一次很快做完的工作流'
/** A workflow (B14 to B16) whose one stop sends an agent out; its carrier has the graph for its main area. */
const flow = instruction =>
  JSON.stringify({
    command: 'run',
    intent: '读 README 的工作流',
    params: {
      graph: {
        start: 'take',
        vars: {},
        nodes: {
          take: { kind: 'take', exits: { taken: { to: 'read' } } },
          read: {
            kind: 'agent',
            agent: "'coding'",
            instruction: JSON.stringify(instruction),
            exits: {
              report: { to: 'end' },
              failed: { to: 'end' },
              withdrawn: { to: 'end' },
              blocked: { to: 'end' },
            },
          },
          end: {
            kind: 'finish',
            reply: "'读完了'",
            exits: { vetoed: { to: 'end', back: 'budget' } },
          },
        },
      },
      input: '读 README',
    },
  })
/** The releases of the replies held halfway, until the scene that asked for one leaves. */
const held = []
const releaseHeld = () => {
  for (const release of held.splice(0)) release()
}

const sse = events => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
const piece = (asked, content) => ({
  model: asked.model,
  choices: [{ delta: { content } }],
})
const STOP = { choices: [{ delta: {}, finish_reason: 'stop' }] }
const final = (asked, content) => `${sse([piece(asked, content), STOP])}data: [DONE]\n\n`
const calls = (asked, list) =>
  `${sse([
    { ...piece(asked, undefined), choices: [{ delta: { tool_calls: list } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])}data: [DONE]\n\n`
const call = (index, id, name, argumentsText) => ({
  index,
  id,
  type: 'function',
  function: { name, arguments: argumentsText },
})

/** Streams the head of a reply and holds the rest until `releaseHeld`: the gateway writes `rest` after `after`. */
function halfway(asked) {
  const { promise, resolve } = Promise.withResolvers()
  held.push(resolve)
  return {
    body: sse(SLOW_HEAD.map(text => piece(asked, text))),
    rest: {
      after: promise,
      body: `${sse([...SLOW_TAIL.map(text => piece(asked, text)), STOP])}data: [DONE]\n\n`,
    },
  }
}

function afterTool(said) {
  if (said.includes(LONG_ASK)) return '构建跑完了：48 个包都通过。'
  if (said.includes(BACKGROUND_ASK)) return '构建在后台跑着，跑完了我再告诉你。'
  if (said.includes(SAY_ASK)) return '派了一个 agent 去读 README，它会先打个招呼。'
  if (said.includes(DISPATCH_ASK)) return '派了一个 agent 去读 README，它读完会告诉我。'
  if (said.includes(WORKFLOW_ASK) || said.includes(WORKFLOW_QUICK_ASK))
    return '工作流在跑了，做完会告诉我。'
  return '命令跑完了，输出是 visual-walk。'
}

function answer({ asked }) {
  const said = asked.by('person').at(-1)?.text ?? ''
  const reply = { status: 200, contentType: 'text/event-stream' }
  if (said.includes('失败'))
    return {
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'the input is rejected', code: 400 } }),
    }
  if (said.includes(SLOW_ASK)) return { ...reply, ...halfway(asked) }
  if (asked.mentions(DISPATCHED) && asked.mentions(SLOWLY)) return { ...reply, ...halfway(asked) }
  const asking = [WORKFLOW_ASK, WORKFLOW_QUICK_ASK].find(ask => said.includes(ask))
  if (asking !== undefined && !asked.answered)
    return {
      ...reply,
      body: calls(asked, [
        call(
          0,
          'call_workflow_visual',
          'DynamicWorkflow',
          flow(asking === WORKFLOW_ASK ? `读一遍 README。${SLOWLY}` : '读一遍 README。'),
        ),
      ]),
    }
  if (asked.mentions(DISPATCHED) && asked.mentions(SAYS) && !asked.answered) {
    const to = /Dispatching session: (\S+)/.exec(asked.transcript)?.[1]
    const hello = JSON.stringify({ command: 'message', params: { to, text: HELLO } })
    return { ...reply, body: calls(asked, [call(0, 'call_hello_visual', 'Agents', hello)]) }
  }
  if (said.includes(SAY_ASK) && !asked.answered)
    return {
      ...reply,
      body: calls(asked, [call(0, 'call_dispatch_hello', 'Agents', DISPATCH_SAY)]),
    }
  if (said.includes(DISPATCH_ASK) && !asked.answered)
    return { ...reply, body: calls(asked, [call(0, 'call_dispatch_visual', 'Agents', DISPATCH)]) }
  if (asked.last?.from === 'tool') return { ...reply, body: final(asked, afterTool(said)) }
  if (said.includes(LONG_ASK))
    return { ...reply, body: calls(asked, [call(0, 'call_shell_long', 'Shell', LONG_SHELL)]) }
  if (said.includes(BACKGROUND_ASK))
    return {
      ...reply,
      body: calls(asked, [call(0, 'call_shell_background', 'Shell', BACKGROUND_SHELL)]),
    }
  if (said.includes('工具'))
    return { ...reply, body: calls(asked, [call(0, 'call_shell_visual', 'Shell', SHELL)]) }
  if (said.includes('问我'))
    return {
      ...reply,
      body: calls(asked, [
        call(0, 'call_ask_visual', 'Ask', ASK),
        call(1, 'call_ask_third', 'Ask', ASK_THIRD),
      ]),
    }
  return { ...reply, body: final(asked, REPLY_MARKDOWN) }
}

const HELPERS = `
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const wait = async (what, find) => {
    for (let i = 0; i < 300; i += 1) {
      const found = find()
      if (found) return found
      await sleep(100)
    }
    throw new Error('timed out waiting for ' + what)
  }
  // The element whose text is \`text\`, or whose accessible name is when it draws only a glyph (an icon button).
  const byText = (selector, text) =>
    [...document.querySelectorAll(selector)].find(element =>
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
  const press = async (selector, text) => {
    const button = await wait('an enabled ' + text, () => {
      const found = byText(selector, text)
      return found && !found.disabled ? found : undefined
    })
    button.click()
  }
  const transcript = () => document.querySelector('section[data-page=conversation]')?.innerText ?? ''
  const conversation = () => document.querySelector('section[data-page=conversation]:not([hidden])')
  const say = async (text, until) => {
    fill(await wait('the composer', () => document.querySelector('[role=combobox][aria-label="输入消息"]')), text)
    await press('button[type=submit]', '发送')
    await wait(until, () => transcript().includes(until))
  }
  const fresh = async () => {
    await press('button', '新建会话')
    await wait('the composer', () => document.querySelector('[role=combobox][aria-label="输入消息"]'))
  }
  const openSession = async title => {
    const row = await wait('the session ' + title, () =>
      [...document.querySelectorAll('.omne-session-item')].find(item => item.textContent.includes(title)))
    row.click()
    await sleep(300)
  }
  const goTo = async title => {
    const link = await wait('the page ' + title, () =>
      [...document.querySelectorAll('.shell-nav-link, [data-nav-page]')].find(item => item.textContent.trim().startsWith(title)))
    link.click()
    await sleep(300)
  }
  const signIn = async (mode, account) => {
    await wait('the login gate', () => document.querySelector('input[name=loginIdentifier]'))
    await press('button', mode)
    fill(document.querySelector('input[name=loginIdentifier]'), account.loginIdentifier)
    fill(document.querySelector('input[name=credential]'), account.credential)
    await press('button[type=submit]', mode === '第一次使用' ? '注册并登录' : '登录')
    await wait('the sidebar', () => document.querySelector('.shell-sidebar'))
  }
  const shown = element => element !== null && element !== undefined && element.getClientRects().length > 0
  const centre = element => {
    const box = element.getBoundingClientRect()
    return [box.left + box.width / 2, box.top + box.height / 2]
  }
  /** The seat the figure sits on: the shown seat nearest its centre, once it has stopped flying. */
  const seatOf = () => {
    const body = document.querySelector('.omne-figure-carried')
    if (!body || body.dataset.phase !== 'seated') return undefined
    const [x, y] = centre(body)
    let nearest
    for (const seat of document.querySelectorAll('[data-figure-seat]')) {
      if (!shown(seat)) continue
      const [left, top] = centre(seat)
      const away = Math.hypot(left - x, top - y)
      if (nearest === undefined || away < nearest.away) nearest = { name: seat.dataset.figureSeat, away }
    }
    return nearest?.name
  }
  /** The running animations that end: not the looping marks, not the ones a scroll drives (the code edges). */
  const ending = () => document.getAnimations().filter(animation =>
    animation.playState === 'running' && animation.timeline === document.timeline &&
    animation.effect?.getTiming().iterations !== Infinity)
  /** Every animation that ends has ended, then a still moment. */
  const settle = async () => {
    try {
      await wait('the animations to end', () => ending().length === 0)
    } catch (failure) {
      const names = ending().map(animation =>
        (animation.animationName ?? animation.transitionProperty ?? animation.id ?? '?') + ' on ' +
        (animation.effect?.target?.className || animation.effect?.target?.tagName))
      throw new Error(failure.message + ': ' + names.join('; '))
    }
    await sleep(${SETTLE_MS})
  }
  const seated = async name => {
    await wait('the figure seated at ' + name, () => seatOf() === name)
    await settle()
  }
  const narrow = () => !window.matchMedia('(min-width: 768px)').matches
  /** Still, with the figure on the seat this screen gives it: the gate, the conversation's header or home. */
  const rest = async () => {
    if (document.querySelector('input[name=loginIdentifier]')) return await seated('gate')
    if (document.querySelector('section[data-page=conversation]:not([hidden])')) return await seated('header')
    if (narrow() && document.querySelector('.shell-sheet') === null) return await settle()
    await seated('home')
  }
  const escape = target => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  const openDrawer = async () => {
    if (document.querySelector('.shell-sheet') === null)
      (await wait('the menu button', () => document.querySelector('.shell-menu'))).click()
    await wait('the drawer', () => document.querySelector('.shell-sheet[data-state=open]'))
    await seated('home')
  }
  const closeDrawer = async () => {
    const sheet = document.querySelector('.shell-sheet')
    if (sheet === null) return
    escape(sheet)
    await wait('the drawer to close', () => document.querySelector('.shell-sheet') === null)
  }
  const openAppearance = async () => {
    if (narrow()) await openDrawer()
    const within = document.querySelector('.shell-sheet') ?? document.querySelector('.shell-sidebar')
    const trigger = await wait('the appearance control', () => within.querySelector('[data-appearance]'))
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
    await wait('the appearance menu', () => document.querySelector('[role=menu][data-state=open]'))
    await settle()
  }
  const closeMenu = async () => {
    const menu = document.querySelector('[role=menu]')
    if (menu === null) return
    escape(menu)
    await wait('the menu to close', () => document.querySelector('[role=menu]') === null)
  }
  const fold = async width => {
    const sidebar = await wait('the sidebar', () => document.querySelector('.shell-sidebar'))
    if (sidebar.dataset.width !== width) sidebar.querySelector('.shell-fold').click()
    const labels = width === 'rail' ? 'hidden' : 'shown'
    await wait('the sidebar ' + width, () => sidebar.dataset.width === width && sidebar.dataset.labels === labels)
    await settle()
  }
  /** The seat and the agent's name in the middle of the header: one control, found by its name. */
  const sideControl = () =>
    [...document.querySelectorAll('section[data-page=conversation]:not([hidden]) header button[aria-controls]')]
      .find(button => button.textContent.trim() === 'Agent')
  const bubble = () => document.querySelector('.omne-session-side[data-presentation=bubble]')
  /** Where the page is wide enough at this size (832 × the size factor), the side content docks instead. */
  const docked = () => document.querySelector(
    'section[data-page=conversation]:not([hidden]) .omne-session-side[data-presentation=docked][data-open=true]')
  const openSide = async () => {
    const control = await wait('the figure and name in the header as a control', sideControl)
    if (control.getAttribute('aria-expanded') !== 'true') control.click()
    await wait('the light ink bubble written, or the side docked at this size',
      () => bubble()?.dataset.ink === 'open' || docked() !== null)
    await settle()
  }
  /** The side folds again, docked or as the bubble: every scene starts from the column at rest (it opens folded). */
  const closeSide = async () => {
    const control = sideControl()
    if (control?.getAttribute('aria-expanded') === 'true') control.click()
    await wait('the bubble folded away and the side undocked', () => bubble() === null && docked() === null)
  }
  // Still, with the side folded as it shows now: the docked fold and the bubble are kept apart, so a scene that
  // docked it at one size and closed the bubble at another leaves the docked one open.
  const restFolded = async () => {
    if (sideControl() !== undefined) await closeSide()
    await rest()
  }
  const reconnecting = () => [...document.querySelectorAll('.shell-reconnecting')].find(shown)
`

const run = (browser, body) => evaluate(browser, `(async () => { ${HELPERS}\n${body} })()`)

async function seed(browser) {
  await run(
    browser,
    `
    await signIn('第一次使用', ${JSON.stringify(ACCOUNT)})
    await fresh()
    await say('请总结一下这一轮做了什么', '这一轮做了什么')
    await say('请调用工具跑一下命令', '命令跑完了')
    await say('这一句会失败', '这一轮失败了')
    await fresh()
    await say('有几件事要问我', 'Agent 在问你')
    await fresh()
    await say(${JSON.stringify(REST_ASK)}, '没有动别的设置')
    await fresh()
    await say(${JSON.stringify(LONG_ASK)}, '构建跑完了')
    await fresh()
    return 'seeded'`,
  )
}

async function signInAgain(browser) {
  await apply(browser, { theme: themes[0], width: WAY_IN, size: 'medium' })
  await run(browser, `await signIn('登录', ${JSON.stringify(ACCOUNT)})`)
}

const client = (stack, name) =>
  createClient(
    domainProtocols.find(protocol => protocol.name === name),
    stack.transport,
  )

async function tenantOf(stack) {
  const current = await client(stack, 'identity')['query-current-tenant']({})
  if (current.outcome !== 'succeeded')
    throw new Error(`query-current-tenant answered ${JSON.stringify(current)}`)
  return current.body.tenantId
}

/** The login ends on the server, as when it is revoked elsewhere: every valid login of the account. */
async function revokeLogins(stack) {
  const identity = client(stack, 'identity')
  const valid = await identity['query-own-valid-logins']({})
  if (valid.outcome !== 'succeeded')
    throw new Error(`query-own-valid-logins answered ${JSON.stringify(valid)}`)
  for (const { loginId } of valid.body.logins) {
    const revoked = await identity['revoke-login']({ targetLoginId: loginId })
    if (revoked.outcome !== 'succeeded' && revoked.outcome !== 'no-change')
      throw new Error(`revoke-login answered ${JSON.stringify(revoked)}`)
  }
  print(`revoked ${valid.body.logins.length} login(s) on the server`)
}

let told = 0
/** The owner writes one to themselves (source owner.posts, type post): strong for the person by default. */
async function tellStrong(stack) {
  told += 1
  const sent = await client(stack, 'notification').send({
    tenant: await tenantOf(stack),
    source: 'owner.posts',
    event: `visual-walk-told-${told}`,
    type: 'post',
    subject: null,
    title: TOLD_TITLE,
    body: '',
    locator: null,
    replaceKey: null,
    renotify: false,
    named: [],
  })
  if (sent.outcome !== 'succeeded')
    throw new Error(`notification send answered ${JSON.stringify(sent)}`)
  print(`sent strong notification ${told}`)
}

/** A told sentence longer than the note's room at every size, so the note is cut short with an ellipsis (OD-20). */
const TOLD_LONG =
  '时间到了：该给阳台的花浇水啦。顺便看看客厅那盆绿萝，叶子有点发黄，先摸摸土干不干，再决定浇多少；浇完把水壶放回门口的架子上。'

/** One notification the owner writes to themselves under its own event id (source owner.posts, type post: strong). */
async function sendOwnPost(stack, event, title, place = null) {
  const sent = await client(stack, 'notification').send({
    tenant: await tenantOf(stack),
    source: 'owner.posts',
    event,
    type: 'post',
    subject: null,
    place,
    title,
    body: '',
    locator: null,
    replaceKey: null,
    renotify: false,
    named: [],
  })
  if (sent.outcome !== 'succeeded' && sent.outcome !== 'no-change')
    throw new Error(`notification send answered ${JSON.stringify(sent)}`)
  print(`sent ${event}`)
}

/** The person's own mark on one of the owner's posts, as the notification page sends it. */
async function markOwnPost(stack, event, operation) {
  const marked = await client(stack, 'notification').mark({
    tenant: await tenantOf(stack),
    recipient: { kind: 'person' },
    source: 'owner.posts',
    event,
    operation,
  })
  if (marked.outcome !== 'succeeded' && marked.outcome !== 'no-change')
    throw new Error(`notification mark answered ${JSON.stringify(marked)}`)
}

/** The session whose first words begin with `words`, as the server lists it. */
async function sessionSaying(stack, words) {
  const listed = await client(stack, 'session')['list-sessions']({
    tenant: await tenantOf(stack),
    cursor: null,
    limit: 50,
  })
  if (listed.outcome !== 'succeeded')
    throw new Error(`list-sessions answered ${JSON.stringify(listed)}`)
  const found = listed.body.sessions.find(({ title }) => title?.startsWith(words))
  if (found === undefined) throw new Error(`no session says ${words}`)
  return found.session
}

/**
 * The inbox the notification page is shot with, once per walk: a conversation with cards that wait and one post, one
 * with more posts than its block draws at once, and what belongs to none: one strong and not yet seen (the dot, done
 * and dismiss), one seen, and one done (restore, under 「全部」). Sent with the figure at home, so the walk waits for the
 * last one's told note: going to the notification page then puts it away instead of it arriving there.
 */
const BUSY_POSTS = [
  '第一章的总结写好了。',
  '第二章的总结写好了。',
  '第三章引的两处数字对不上，先照原文写了。',
  '第四章的总结写好了。',
  '全书的提要写好了，共一千二百字。',
]
const INBOX_NEW = '构建失败：主分支的第 214 次构建没有通过。'
let inboxSeeded = false
async function seedInbox(walk) {
  if (inboxSeeded) return
  inboxSeeded = true
  const { stack } = walk
  const asking = await sessionSaying(stack, '有几件事要问我')
  const busy = await sessionSaying(stack, '请总结')
  await sendOwnPost(
    stack,
    'visual-walk-inbox-asking',
    '发布说明的初稿写好了，等你答完再接着改。',
    asking,
  )
  for (const [at, title] of BUSY_POSTS.entries())
    await sendOwnPost(stack, `visual-walk-inbox-busy-${at}`, title, busy)
  await sendOwnPost(stack, 'visual-walk-inbox-done', '张三在「发布计划」里提到了你。')
  await markOwnPost(stack, 'visual-walk-inbox-done', 'done')
  await sendOwnPost(stack, 'visual-walk-inbox-seen', '日程提醒：周五下午三点的评审改到四点。')
  await markOwnPost(stack, 'visual-walk-inbox-seen', 'seen')
  await sendOwnPost(stack, 'visual-walk-inbox-new', INBOX_NEW)
  await run(
    walk.browser,
    `await wait('the told note of the last one', () =>
      document.querySelector('.omne-told-note:not([inert])')?.textContent.includes(${JSON.stringify(INBOX_NEW)}))`,
  )
}

/** The protocol carries a JSON value as a tagged tree, as the command line builds it (cli `json-tree.ts`). */
function jsonTree(value) {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: JSON.stringify(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(jsonTree) }
  return {
    kind: 'object',
    entries: Object.entries(value).map(([key, entry]) => ({ key, value: jsonTree(entry) })),
  }
}

/** A reminder the owner keeps, written as the command line's definition file is (`omne schedule create`). */
function reminder(label, recurrence, body) {
  return {
    label,
    recurrence,
    limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
    binding: { kind: 'followUserEnvironment' },
    calendarOverlay: null,
    purpose: {
      kind: 'reminder',
      content: { title: label, body },
      admissionPolicy: 'reminder-window-v1',
      overlap: 'parallel',
    },
  }
}

const SINCE = '2026-11-01T00:00:00'
const cron = expression => ({ kind: 'cron', expression, begin: SINCE, until: null })
/**
 * The schedules the schedule page is shot with: two in effect, one draft and one paused, so the list shows the
 * state word only where it is not the normal one. The first is the one the selected scene opens.
 */
const SCHEDULES = [
  {
    id: 'monthly',
    state: 'active',
    definition: reminder(
      '交月报',
      {
        kind: 'position',
        period: 'month',
        interval: 1,
        begin: SINCE,
        until: null,
        ordinal: 'last',
        selector: { kind: 'workingDay' },
        times: ['17:00:00'],
      },
      '交本月的月报',
    ),
  },
  {
    id: 'standup',
    state: 'active',
    definition: reminder('周一早会', cron('30 9 * * 1'), '十点前把上周的进展写进周报'),
  },
  {
    id: 'review',
    state: 'draft',
    definition: reminder('季度复盘', cron('0 15 1 1,4,7,10 *'), '回顾这一季的目标与结果'),
  },
  {
    id: 'plants',
    state: 'active',
    pause: true,
    definition: reminder('给阳台的花浇水', cron('0 8 * * *'), '先摸摸土干不干'),
  },
]
const SCHEDULE_OPENED = SCHEDULES[0].definition.label

/**
 * The owner makes the schedules through the schedule protocol, once per walk, the way the command line does; then the
 * page reads its list again with its 刷新, since the list does not follow the server by itself.
 */
let schedulesSeeded = false
async function seedSchedules(walk) {
  const { stack } = walk
  if (!schedulesSeeded) {
    schedulesSeeded = true
    const schedule = client(stack, 'schedule')
    const tenant = await tenantOf(stack)
    for (const { id, state, pause, definition } of SCHEDULES) {
      const created = await schedule['create-schedule']({
        tenant,
        createId: `visual-walk-${id}`,
        definition: jsonTree(definition),
        state,
        reason: null,
      })
      if (created.outcome !== 'succeeded')
        throw new Error(`create-schedule ${id} answered ${JSON.stringify(created)}`)
      if (pause !== true) continue
      const paused = await schedule['manage-schedule']({
        tenant,
        actionId: `visual-walk-${id}-pause`,
        schedule: created.body.schedule,
        revision: created.body.revision,
        action: { kind: 'pause', reason: null },
      })
      if (paused.outcome !== 'succeeded')
        throw new Error(`manage-schedule ${id} answered ${JSON.stringify(paused)}`)
    }
    print(`made ${SCHEDULES.length} schedules`)
  }
  await run(
    walk.browser,
    `
    await goTo('日程')
    await press('section[data-page=schedules] button', '刷新')
    await wait('the schedules listed', () =>
      document.querySelector('section[data-page=schedules]')?.textContent.includes(${JSON.stringify(SCHEDULE_OPENED)}))`,
  )
}

/** The schedule page has read what it shows: nothing on it is loading. */
const SCHEDULES_READ = `
  await wait('the schedule page read', () => {
    const page = document.querySelector('section[data-page=schedules]')
    return page !== null && page.querySelector('[role=status][aria-label="读取中"]') === null
  })`

/** Where the told note ends against the first row of the navigation under it, printed for each shot (OD-20). */
async function reportTold(walk) {
  const seen = await evaluate(
    walk.browser,
    `(() => {
      const note = document.querySelector('.omne-told-note')
      const words = note?.querySelector('.omne-told-note-words')
      const row = document.querySelector('.shell-navigation-content .shell-nav-link')
      const label = row?.querySelector('.shell-link-label')
      if (!note || !words || !row || !label) return null
      const line = Number.parseFloat(getComputedStyle(words).lineHeight)
      const bottom = note.getBoundingClientRect().bottom
      const rowTop = row.getBoundingClientRect().top
      const textTop = label.getBoundingClientRect().top
      return {
        size: document.documentElement.dataset.size ?? 'medium',
        window: innerWidth + 'x' + innerHeight,
        cap: note.style.getPropertyValue('--omne-told-lines'),
        lines: Math.round(words.clientHeight / line),
        cut: words.scrollHeight > words.clientHeight + 1,
        noteBottom: Math.round(bottom * 100) / 100,
        rowTop: Math.round(rowTop * 100) / 100,
        toRow: Math.round((rowTop - bottom) * 100) / 100,
        toText: Math.round((textTop - bottom) * 100) / 100,
      }
    })()`,
  )
  print(`TOLD ${JSON.stringify(seen)}`)
}

const ON_ASSETS = `await goTo('资产'); await seated('home')`

/** The page of one asset: its category chosen, any page open there closed, its row entered and its portrait drawn. */
const onAsset = (tab, name) => `
  await goTo('资产')
  const assets = document.querySelector('section[data-page=assets]')
  const panel = () => assets.querySelector('[role=tabpanel]:not([hidden])')
  const tab = await wait('the tab ' + ${JSON.stringify(tab)}, () =>
    [...assets.querySelectorAll('[role=tablist][aria-label="资产的类别"] [role=tab]')].find(item => item.textContent === ${JSON.stringify(tab)}))
  tab.click()
  await wait('the panel of the tab', () => tab.getAttribute('aria-selected') === 'true' && panel())
  for (let back = panel().querySelector('.assets-asset button[aria-label^="回到"]'); back; back = panel().querySelector('.assets-asset button[aria-label^="回到"]')) {
    back.click()
    await sleep(100)
  }
  const row = await wait('the row of ' + ${JSON.stringify(name)}, () =>
    panel().querySelector('li.assets-item[aria-label=' + JSON.stringify(${JSON.stringify(name)}) + '] [data-asset-row]'))
  row.click()
  await wait('the portrait of ' + ${JSON.stringify(name)}, () => panel().querySelector('.assets-asset .assets-portrait'))
  await seated('home')`
/** Scrolls the open asset page to the start of its portrait, the information part. */
const TO_PORTRAIT = `
  document.querySelector('section[data-page=assets] [role=tabpanel]:not([hidden]) .assets-asset .assets-portrait')
    .scrollIntoView({ block: 'start' })
  await sleep(100)`

/** The calendar page with its shipped calendars and their health read: no loading state left in that section. */
const ON_CALENDAR = `
  await goTo('日历')
  await wait('the shipped calendars and their health', () =>
    document.querySelector('#calendar-shipped .setting-row') &&
    !document.querySelector('#calendar-shipped [aria-label=读取中]'))`

/** A word the seeded conversations hold (REST_ASK and the reply that changes the port), and one none of them do. */
const SEARCH_FOUND = '端口'
const SEARCH_NONE = '不存在的词'
/** Asks the search page for `text` as Enter does; with `until`, waits for what the answer draws. */
const searchFor = (text, until) => `
  const box = await wait('the search field', () =>
    document.querySelector('.omne-search form input:not([type=checkbox])'))
  fill(box, ${JSON.stringify(text)})
  await sleep(100)
  box.form.requestSubmit()
  ${until === null ? 'await sleep(300)' : `await wait('the answer', () => document.querySelector(${JSON.stringify(until)}))`}`

/**
 * The first run, signed in as an account without a session (OD-42, OD-43): the conversation page draws no header and
 * says one line in its middle, the figure stays at home, the empty session list says nothing; the sidebar's 新建会话
 * row and its foot are in the same shot. Throws when anything says the empty state twice.
 */
const FIRST_RUN_STILL = `
  await wait('the conversation page', () => document.querySelector('section[data-page=conversation]:not([hidden])'))
  await seated('home')
  const page = document.querySelector('section[data-page=conversation]:not([hidden])')
  if (page.querySelector('header, [data-figure-seat]') !== null)
    throw new Error('the conversation page draws a header or a seat with no session')
  if (page.innerText.trim() !== '点「新建会话」开始一段对话。')
    throw new Error('the empty conversation page says: ' + page.innerText)
  if (document.querySelector('.omne-sessions')?.innerText.trim() !== '')
    throw new Error('the empty session list says: ' + document.querySelector('.omne-sessions')?.innerText)
  await settle()`
const WIDE_ONLY = ['1440', '1100']

/**
 * A scene: `act` brings the app there once, at the way-in window; `each` brings what does not outlast a change of
 * window, theme or size again before every shot (by default: still, with the figure seated); `leave` puts the app
 * back for the next scene. A step is a script run in the page with the helpers above, or a function of the walk
 * run outside the page. `widths` and `sizes` name the windows and text sizes the scene means something in; `fit`
 * measures every line map on each shot (loop-checks.mjs, printed as FIT); `breaks`
 * says it ends the login or stops the server, so it runs after the others.
 */
/** The side open on 「后台」, its call unfolded with output: B9 and the tooltip of the call's stop. */
const ON_BACKGROUND = `
      if (bubble() !== null) await closeSide()
      await rest()
      await openSide()
      const side = conversation().querySelector('.omne-session-side')
      const tab = await wait('the side’s 后台 tab', () =>
        [...side.querySelectorAll('[data-segment]')].find(item => item.textContent.trim().startsWith('后台')))
      if (tab.getAttribute('aria-pressed') !== 'true') tab.click()
      const intent = ${JSON.stringify(BACKGROUND_INTENT)}
      await wait('the background call', () => side.innerText.includes(intent))
      // Unfold the call where its line folds; a pane that shows every call unfolded has nothing to press.
      const line = [...side.querySelectorAll('[aria-expanded]')].find(item => item.textContent.includes(intent))
      if (line !== undefined && line.getAttribute('aria-expanded') !== 'true') line.click()
      await wait('the call’s output', () => side.innerText.includes('waiting for the next change'))
      await settle()`

/** The side open on 「环」: the loop of this session drawn as a line map (a tab when the side has more than one). */
const ON_LOOP = `
      if (bubble() !== null) await closeSide()
      await rest()
      await openSide()
      const side = conversation().querySelector('.omne-session-side')
      const tab = [...side.querySelectorAll('[data-segment]')].find(item => item.textContent.trim() === '环')
      if (tab !== undefined && tab.getAttribute('aria-pressed') !== 'true') tab.click()
      await wait('the loop drawn as a line map', () => side.querySelector('.omne-linemap [role=option]') !== null)
      await settle()`

/** From the conversation that started a workflow, into its carrier through the row of 环 that lists it. */
const OPEN_CARRIER = `
      await openSide()
      const side = conversation().querySelector('.omne-session-side')
      const tab = [...side.querySelectorAll('[data-segment]')].find(item => item.textContent.trim() === '环')
      if (tab !== undefined && tab.getAttribute('aria-pressed') !== 'true') tab.click()
      await wait('the carrier listed', () => side.querySelector('.omne-session-child') !== null)
      side.querySelector('.omne-session-child [aria-label="进入这个会话"]').click()
      await wait('the carrier page', () => conversation()?.querySelector('.omne-session-carrier') !== null)
      await closeSide()`
const CARRIER_NOW = `conversation().querySelector('.omne-session-carrier .agent-loop-now')?.textContent ?? ''`

const pointerAt = (x, y) => walk =>
  walk.browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
const shiftKey = type => walk =>
  walk.browser.send('Input.dispatchKeyEvent', {
    type,
    key: 'Shift',
    code: 'ShiftLeft',
    windowsVirtualKeyCode: 16,
  })

/** An icon button's name shows on a pointer resting on it and on keyboard focus (A1); `find` is in-page code. */
function tipScenes(id, title, { act, ready = 'await rest()', find, leave = [], sizes }) {
  const target = `await wait('the icon button', () => ${find})`
  const tooltip = `await wait('the tooltip', () => document.querySelector('[role=tooltip]'))\n await settle()`
  const away = [pointerAt(1, 1), 'document.activeElement?.blur()']
  return [
    {
      id: `${id}-hover`,
      title: `${title}：指针停在上面`,
      widths: ['1440'],
      sizes,
      act,
      each: [
        ...away,
        `${ready}\n ;(${target}).scrollIntoView({ block: 'nearest' })\n await settle()`,
        async walk => {
          const at = await run(
            walk.browser,
            `const box = (${target}).getBoundingClientRect()\n return { x: box.x + box.width / 2, y: box.y + box.height / 2 }`,
          )
          await pointerAt(at.x, at.y)(walk)
        },
        tooltip,
      ],
      leave: [...away, ...[leave].flat()],
    },
    {
      id: `${id}-focus`,
      title: `${title}：键盘聚焦`,
      widths: ['1440'],
      sizes,
      act,
      each: [
        ...away,
        ready,
        shiftKey('keyDown'),
        shiftKey('keyUp'),
        `;(${target}).focus()\n ${tooltip}`,
      ],
      leave: [...away, ...[leave].flat()],
    },
  ]
}

/**
 * R7 W1, the decision paper. Each scene has its own conversation: the release card (C2-decision-one) asks for the
 * permission mode 需要时问我 first; the two-question paper (C2-decision-two) is the walk's three questions with one
 * of them answered from outside the page, so the page reads two; that same paper answered (C3-decision-answered) and
 * sent (C3-decision-sent). A section closed elsewhere cannot be brought about on purpose in the real app: the specimen
 * page draws it from card data (C4-decision-closed, demo/specimen/decision.tsx). The C3 scenes go on in the
 * conversation C2-decision-two left open (it has no title of its own until its turn ends), so they run after it.
 */
const RELEASE_ASK = '用工具删掉资料库里的搬家清单草稿'
const TWO_ASK = '先问我两件事'
const THIRD_QUESTION = './dist 下的构建缓存要留着吗？'
const DECISION_HELPERS = `
  const paper = () => conversation()?.querySelector('.hitl-paper') ?? null
  const twoOpen = () => paper()?.querySelectorAll('article').length === 2 &&
    sectionOf('开发服务器用哪个端口？') !== undefined && sectionOf('新分支叫什么？') !== undefined
  const sectionOf = title => [...(paper()?.querySelectorAll('article') ?? [])].find(item =>
    item.querySelector('h3')?.textContent.trim() === title)
  const pick = (section, label) => {
    const row = [...section.querySelectorAll('[role=radio]')].find(item =>
      item.querySelector('.omne-choice-label')?.textContent.trim() === label)
    // A row in a closed fold (这一类动作, 自己写，或不回答): the fold is opened first, as a person would.
    row.closest('[inert]')?.closest('.omne-disclosure')?.querySelector('.omne-disclosure-trigger')?.click()
    row.click()
  }
  const keyOn = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
`
/** The session's permission mode through its heading select, opened and chosen with the keys. */
const MODE_ASK = `
  const trigger = await wait('the permission mode', () => conversation()?.querySelector('[aria-label="权限处理"]'))
  if (!trigger.textContent.includes('需要时问我')) {
    trigger.focus()
    keyOn(trigger, 'Enter')
    const item = await wait('the 需要时问我 option', () =>
      [...document.querySelectorAll('[role=option]')].find(option => option.textContent.includes('需要时问我')))
    item.focus()
    keyOn(item, 'Enter')
    await wait('the mode in force', () => trigger.textContent.includes('需要时问我'))
  }`

/** Every pending card of the walk's tenant, read the way the page reads them. */
async function pendingCards(stack) {
  const hitl = client(stack, 'human-intervention')
  const tenant = await tenantOf(stack)
  const items = []
  let cursor = null
  do {
    const page = await hitl['list-cards']({
      tenant,
      filter: { states: ['pending'] },
      cursor,
      limit: 100,
    })
    if (page.outcome !== 'succeeded') throw new Error(`list-cards answered ${JSON.stringify(page)}`)
    items.push(...page.body.items)
    cursor = page.body.next
  } while (cursor !== null)
  return { hitl, tenant, items }
}

const decisionSessions = new Set()
async function noteSessions(walk) {
  for (const item of (await pendingCards(walk.stack)).items)
    decisionSessions.add(item.origin.sessionRef)
}

/** The third question of the conversation that has just asked: answered outside the page, as on another device. */
async function answerThird(walk) {
  const { hitl, tenant, items } = await pendingCards(walk.stack)
  const card = items.find(
    item =>
      !decisionSessions.has(item.origin.sessionRef) && item.card.question.title === THIRD_QUESTION,
  )
  if (card === undefined) throw new Error('no third question in the new conversation')
  const sent = await hitl['submit-reply']({
    tenant,
    card: card.card.ref,
    expectedRevision: card.card.revision,
    reply: { kind: 'selection', optionId: card.card.question.options[0].id },
    replyId: crypto.randomUUID(),
  })
  if (sent.outcome !== 'succeeded') throw new Error(`submit-reply answered ${JSON.stringify(sent)}`)
  print('answered the third question outside the page')
}

/**
 * The paper's box and its parts' insets, measured in the page after each shot's way in, for the comparison with the
 * reference: the left edge of the agent's paper it shares, the column it stands in, and each part's padding.
 */
async function measureDecision(walk) {
  const measured = await evaluate(
    walk.browser,
    `(() => {
      const box = element => {
        if (!element) return null
        const rect = element.getBoundingClientRect()
        return { left: Math.round(rect.left * 100) / 100, top: Math.round(rect.top * 100) / 100,
          width: Math.round(rect.width * 100) / 100, height: Math.round(rect.height * 100) / 100 }
      }
      const style = (element, ...properties) => element && Object.fromEntries(properties.map(property =>
        [property, getComputedStyle(element).getPropertyValue(property)]))
      const page = document.querySelector('section[data-page=conversation]:not([hidden])')
      const paper = page?.querySelector('.hitl-paper')
      const section = paper?.querySelector('.hitl-section')
      const part = selector => section?.querySelector(selector)
      return {
        window: innerWidth, size: document.documentElement.dataset.size ?? 'medium',
        column: box(page?.querySelector('.omne-session-main')),
        agentBubble: box([...(page?.querySelectorAll('.omne-message:not([data-role=user]) .omne-message-body') ?? [])].at(-1)),
        processRow: box(page?.querySelector('.omne-conversation .omne-transcript-row')),
        paper: box(paper), paperStyle: style(paper, 'padding-bottom', 'border-radius', 'box-shadow'),
        kind: style(part('.hitl-kind'), 'padding', 'font-size', 'gap'), kindMark: box(part('.hitl-kind-mark')),
        title: style(part('.hitl-title'), 'padding', 'font-size', 'font-weight'),
        text: style(part('.hitl-text'), 'padding'), who: style(part('.hitl-who'), 'margin'),
        facts: style(part('.hitl-facts'), 'margin', 'padding-top', 'row-gap', 'column-gap', 'font-size'),
        fold: style(part('.hitl-fold'), 'margin'), options: style(part('.hitl-options'), 'margin'),
        row: style(part('.omne-choice-row'), 'min-height', 'padding', 'column-gap'),
        mark: box(part('.omne-choice-mark')),
        foot: style(paper?.querySelector('.hitl-foot'), 'padding'),
        submit: box([...(paper?.querySelectorAll('.hitl-actions button') ?? [])][0]),
      }
    })()`,
  )
  print(`MEASURE ${JSON.stringify(measured)}`)
}

/**
 * R7b W1, a paper of one release card answered with its options as buttons, drawn on the specimen page from card
 * data (`?decision=release`): the release card the walk's server lists does not carry its options' roles and the
 * time it was asked until the authorization side gives them, so the glyphs and the time are shown from the
 * specimen's card. C2-decision-roles is the paper at rest (against 08-decision-live); C2-decision-lasting opens
 * 这一类动作 and chooses a lasting option, so 取消 and an armed 提交 stand in for the buttons; C2-decision-own opens
 * 自己写，或不回答 and writes the person's own words. C2-decision-rows is the specimen's two-section paper in rows,
 * its release section's rows not chosen, under the pointer, chosen and not offered, for the close crop of the rows.
 */
function onDecisionSpecimen(query, ...steps) {
  return [
    walk => navigate(walk.browser, `${walk.stack.origin}specimen/index.html?${query}`),
    `${DECISION_HELPERS}
      await wait('the specimen', () => document.querySelector('[data-specimen=ready] .hitl-paper article'))`,
    ...steps.map(step => `${DECISION_HELPERS}\n${step}`),
  ]
}

const LEAVE_SPECIMEN = [
  pointerAt(1, 1),
  walk => navigate(walk.browser, walk.stack.origin),
  `await wait('the app', () => document.querySelector('.shell-sidebar, input[name=loginIdentifier]'))`,
]

/** The row of the specimen's release section the pointer rests on, for C2-decision-rows. */
const ROW_UNDER_POINTER = `[...document.querySelectorAll('.hitl-paper article[data-kind=release] [role=radio]')]
  .find(item => item.querySelector('.omne-choice-label')?.textContent.trim() === '以后都放行')`

function releaseVerdictScenes() {
  const release = `[...document.querySelectorAll('.hitl-paper article')].find(item => item.dataset.kind === 'release')`
  return [
    {
      id: 'C2-decision-roles',
      title: '样张：一张放行卡是钮式，钮的字形照角色，种类行尾是提问的时间（对 08-decision-live）',
      tiers: true,
      onSpecimen: true,
      act: onDecisionSpecimen('decision=release'),
      each: 'await settle()',
      leave: LEAVE_SPECIMEN,
    },
    {
      id: 'C2-decision-lasting',
      title: '样张：钮式下打开「这一类动作」并选了一档，纸底换成「取消」与武装的「提交」',
      tiers: true,
      onSpecimen: true,
      act: onDecisionSpecimen(
        'decision=release',
        `pick(${release}, '这个会话里都放行')
        await wait('取消 and the armed 提交', () => document.querySelector('.hitl-actions [data-variant=destructive]'))`,
      ),
      each: 'await settle()',
      leave: LEAVE_SPECIMEN,
    },
    {
      id: 'C2-decision-own',
      title: '样张：钮式下打开「自己写，或不回答」，选了用自己的话回答并写了字',
      tiers: true,
      onSpecimen: true,
      act: onDecisionSpecimen(
        'decision=release',
        `const section = ${release}
        pick(section, '用自己的话回答')
        fill(await wait('the words', () => section.querySelector('textarea')), '先只删这一份，别的留着')
        await wait('取消 and 提交', () => [...document.querySelectorAll('.hitl-actions button')]
          .map(item => item.textContent.trim()).join(',') === '取消,提交')`,
      ),
      each: 'await settle()',
      leave: LEAVE_SPECIMEN,
    },
    {
      id: 'C2-decision-rows',
      title: '样张：一组选择行，没选中、指针下、选中与给不出的四种（4 倍裁图用）',
      widths: ['1440'],
      onSpecimen: true,
      act: onDecisionSpecimen('decision', `pick(${release}, '这个会话里都放行')`),
      each: [
        pointerAt(1, 1),
        'await settle()',
        async walk => {
          const at = await run(
            walk.browser,
            `const box = (${ROW_UNDER_POINTER}).getBoundingClientRect()\n return { x: box.x + box.width / 2, y: box.y + box.height / 2 }`,
          )
          await pointerAt(at.x, at.y)(walk)
        },
        'await settle()',
        measureRows,
      ],
      leave: LEAVE_SPECIMEN,
    },
  ]
}

/** A value no real secret looks like: the walk types it into the form's secret field and then looks for it. */
const FORM_SECRET = 'walk-form-secret-value'

const FORM_HELPERS = `
  const fieldOf = label => [...document.querySelectorAll('.hitl-form-field')].find(item =>
    item.querySelector('.hitl-form-head > label')?.textContent.trim() === label)
  // One thing at a time, as a person does it: the page draws what was done before the next thing is done.
  const drawn = () => new Promise(resolve => setTimeout(resolve, 50))
  const write = async (label, text) => {
    fill(fieldOf(label).querySelector('input'), text)
    await drawn()
  }
  const mark = async label => {
    ;[...document.querySelectorAll('.hitl-form [role=checkbox]')].find(item =>
      (item.getAttribute('aria-label') ?? item.parentElement.querySelector('label')?.textContent.trim()) === label).click()
    await drawn()
  }
  const choose = async (label, option) => {
    const trigger = fieldOf(label).querySelector('[role=combobox]')
    trigger.focus()
    keyOn(trigger, 'Enter')
    const item = await wait('the option ' + option, () =>
      [...document.querySelectorAll('[role=option]')].find(each => each.textContent.includes(option)))
    item.focus()
    keyOn(item, 'Enter')
    await wait('the option chosen', () => trigger.textContent.includes(option))
    await drawn()
  }
  const fillForm = async count => {
    await write('账号', 'ada@example.com')
    await write('密码', '${FORM_SECRET}')
    await mark('加密「账号」')
    await choose('纸箱大小', '中号')
    await mark('胶带')
    await mark('气泡膜')
    await write('数量', count)
    fieldOf('要发票').querySelector('[role=switch]').click()
    await drawn()
    await mark('记住这次填的值')
    await wait('the form filled', () =>
      fieldOf('数量').querySelector('input').value === count &&
      fieldOf('要发票').querySelector('[role=switch]').getAttribute('aria-checked') === 'true' &&
      document.querySelectorAll('.hitl-form-choices [role=checkbox][aria-checked=true]').length === 2)
  }
`

/**
 * R7c W1, a form card, drawn on the specimen page from card data (`?decision=form`): no scripted model of the walk
 * calls Ask's form. C2-decision-form is the card at rest: where its secret values go, a row a field, the asker's own
 * 加密 mark held, the marks for the whole form. C2-decision-form-filled is the card filled in, one more field marked
 * secret by the person and a count that is not a number, so 提交 is held. C2-decision-form-sent is the card after
 * 提交, its result unknown: the walk fails when the secret value is still anywhere on the page.
 */
function formCardScenes() {
  const scene = (id, title, ...steps) => ({
    id,
    title,
    tiers: true,
    onSpecimen: true,
    act: onDecisionSpecimen('decision=form', ...steps.map(step => `${FORM_HELPERS}\n${step}`)),
    each: 'await settle()',
    leave: LEAVE_SPECIMEN,
  })
  return [
    scene('C2-decision-form', '样张：一张表单卡，字段、去处、出卡方标的加密与整张表的两个勾'),
    scene(
      'C2-decision-form-filled',
      '样张：表单卡填了一半，人多勾了一个加密，数量填的不是数，「提交」按不了',
      `await fillForm('十二')
      await wait('the count marked', () => fieldOf('数量').querySelector('input[aria-invalid=true]'))`,
    ),
    scene(
      'C2-decision-form-sent',
      '样张：表单卡交出去之后结果不明，加密的值已经不在页面上',
      `await fillForm('12')
      await press('.hitl-paper button', '提交')
      await wait('the result unknown', () => document.querySelector('.hitl-paper article[data-state=unknown]'))
      if (document.documentElement.innerHTML.includes('${FORM_SECRET}'))
        throw new Error('the secret value is still on the page after the form was sent')`,
    ),
  ]
}

/** The box of the specimen's release rows in the page, printed for the close crop. */
async function measureRows(walk) {
  const box = await evaluate(
    walk.browser,
    `(() => {
      const rows = document.querySelector('.hitl-paper article[data-kind=release] .hitl-options')
      const rect = rows?.getBoundingClientRect()
      return rect && { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    })()`,
  )
  print(`ROWS ${JSON.stringify(box)}`)
}

const DECISION_SCENES = [
  {
    id: 'C2-decision-one',
    title: '一张放行卡：转写末尾的纸上一节（对 08-decision-live）',
    tiers: true,
    act: `${DECISION_HELPERS}
      await fresh()
      await say('先说一句话', '这一轮做了什么')
      ${MODE_ASK}
      await say(${JSON.stringify(RELEASE_ASK)}, '需要你授权')`,
    each: ['await rest()', measureDecision],
  },
  {
    id: 'C2-decision-two',
    title: '两题叠在一张纸上',
    act: [
      noteSessions,
      `${DECISION_HELPERS}
      await fresh()
      await say(${JSON.stringify(TWO_ASK)}, 'Agent 在问你')
      await wait('three sections on the paper', () => paper()?.querySelectorAll('article').length === 3)`,
      answerThird,
      `${DECISION_HELPERS}
      await wait('two sections on the paper', () => paper()?.querySelectorAll('article').length === 2)`,
    ],
  },
  {
    id: 'C3-decision-answered',
    title: '几题都作答好，提交钮可按',
    act: `${DECISION_HELPERS}
      await wait('the two-question paper C2-decision-two left open', twoOpen)
      const port = sectionOf('开发服务器用哪个端口？')
      pick(port, '8081（推荐）')
      const branch = sectionOf('新分支叫什么？')
      pick(branch, '用自己的话回答')
      fill(await wait('the words', () => branch.querySelector('textarea')), 'feature/decision-paper')
      await wait('the submit enabled', () => {
        const submit = [...paper().querySelectorAll('button')].find(item => item.textContent.trim() === '提交')
        return submit !== undefined && !submit.disabled
      })`,
  },
  {
    id: 'C3-decision-sent',
    title: '提交之后纸离开，转写里是那几次调用的行',
    act: `${DECISION_HELPERS}
      await wait('the two-question paper C2-decision-two left open', twoOpen)
      await press('section[data-page=conversation]:not([hidden]) .hitl-paper button', '提交')
      await wait('the paper gone', () => paper() === null)
      await wait('the reply after the answers', () => transcript().includes('命令跑完了'))`,
  },
  {
    id: 'C4-decision-closed',
    title: '样张：一节被关掉（已在别处答了），另一节还等着放行',
    onSpecimen: true,
    act: [
      walk => navigate(walk.browser, `${walk.stack.origin}specimen/index.html?decision`),
      `${DECISION_HELPERS}
      await wait('the specimen', () => document.querySelector('[data-specimen=ready] .hitl-paper'))
      const question = [...document.querySelectorAll('.hitl-paper article')].find(item =>
        item.querySelector('h3')?.textContent.trim() === '开发服务器用哪个端口？')
      pick(question, '3000')
      await press('.hitl-paper button', '提交')
      await wait('the section closed', () => question.querySelector('.hitl-kind')?.textContent.includes('已关闭'))`,
    ],
    each: 'await settle()',
    leave: [
      walk => navigate(walk.browser, walk.stack.origin),
      `await wait('the sidebar', () => document.querySelector('.shell-sidebar'))`,
    ],
  },
  ...releaseVerdictScenes(),
  ...formCardScenes(),
]

const SCENES = [
  {
    id: 'A1-gate',
    title: '冷启动到登录门',
    before: true,
    tiers: true,
    act: `
      await wait('the login gate', () => document.querySelector('input[name=loginIdentifier]'))
      await wait('the stage beside it', () => document.querySelector('.shell-stage-ink'))
      await sleep(5500)`,
  },
  {
    id: 'A2-login-failed',
    title: '登录失败：表单下的一句行内通知',
    before: true,
    act: `
      await wait('the login gate', () => document.querySelector('input[name=loginIdentifier]'))
      await press('button', '登录')
      fill(document.querySelector('input[name=loginIdentifier]'), ${JSON.stringify(ACCOUNT.loginIdentifier)})
      fill(document.querySelector('input[name=credential]'), 'not-the-password')
      await press('button[type=submit]', '登录')
      await wait('the failure under the form', () =>
        document.querySelector('.shell-gate-card [role=alert]')?.textContent.includes('登录名或密码不对'))`,
  },
  {
    id: 'A2-expired',
    title: '登录失效后回到门：门上的形写出原因',
    breaks: 'login',
    act: [
      ON_ASSETS,
      walk => revokeLogins(walk.stack),
      `
      if (document.querySelector('.shell-sidebar') !== null) await goTo('通知')
      await wait('the login gate', () => document.querySelector('input[name=loginIdentifier]'))`,
    ],
    each: `
      await rest()
      await wait('the reason written by the figure', () =>
        document.querySelector('.shell-gate-notice')?.dataset.ink === 'open')
      await settle()`,
  },
  {
    id: 'A9-first-run',
    title: '第一次登录、还没有会话：形在家，主区一行，侧栏的新建会话与底部',
    before: true,
    tiers: true,
    widths: WIDE_ONLY,
    act: `
      await signIn('第一次使用', ${JSON.stringify(FIRST_RUN)})
      ${FIRST_RUN_STILL}`,
    each: FIRST_RUN_STILL,
    leave: `
      const account = await wait('the account control', () => document.querySelector('.identity-account-control'))
      account.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
      const out = await wait('the account menu', () =>
        [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(item => item.textContent.trim() === '退出登录'))
      out.click()
      await wait('the login gate', () => document.querySelector('input[name=loginIdentifier]'))`,
  },
  {
    id: 'A3-rest',
    title: '登录后的静止：形在家，一页选中（日程）',
    tiers: true,
    act: `await goTo('日程')`,
  },
  {
    id: 'A4-rail',
    title: '侧栏折成窄条',
    widths: WIDE_ONLY,
    act: ON_ASSETS,
    each: `await fold('rail'); await rest()`,
    leave: `await fold('expanded')`,
  },
  { id: 'A5-page', title: '选中「资产」一页', act: ON_ASSETS },
  {
    id: 'A6-appearance',
    title: '外观菜单打开',
    act: ON_ASSETS,
    each: `await closeMenu(); await openAppearance()`,
    leave: `await closeMenu(); await closeDrawer()`,
  },
  {
    id: 'A7-disconnected',
    title: '断开服务：重连那一行',
    breaks: 'server',
    act: [
      ON_ASSETS,
      async walk => {
        await walk.stack.server.stop()
        print('stopped the walk’s own server')
      },
      `await wait('the reconnecting line', reconnecting)`,
    ],
    each: `
      if (narrow()) await openDrawer()
      await wait('the reconnecting line', reconnecting)
      await rest()`,
  },
  {
    id: 'A8-drawer',
    title: '720 宽，抽屉打开',
    widths: ['720'],
    act: ON_ASSETS,
    each: `await closeDrawer(); await openDrawer()`,
    leave: `await closeDrawer()`,
  },
  {
    id: 'B1-conversation',
    title: '长会话',
    tiers: true,
    act: `await openSession('请总结')`,
  },
  {
    id: 'B1-side-bubble',
    title: '1100 宽，对话头展开的淡墨框',
    widths: ['1100'],
    act: `await openSession('请总结')`,
    each: `await closeSide(); await openSide()`,
    leave: `await closeSide()`,
  },
  {
    id: 'B1-rest',
    title: '静止的对话：转写停在一轮完成的回复上',
    act: `
      await openSession(${JSON.stringify(REST_ASK)})
      await wait('the finished reply', () => transcript().includes('没有动别的设置'))`,
  },
  {
    id: 'B1-mode-changed',
    title: '在对话头里改了权限处理：下拉的脸就是新值，头部不写「已改为……」',
    widths: ['1440'],
    act: `
      await fresh()
      const trigger = await wait('the permission dropdown', () =>
        conversation().querySelector('header [role=combobox][aria-label="权限处理"]'))
      const before = trigger.textContent.trim()
      trigger.focus()
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      const option = await wait('another mode', () =>
        [...document.querySelectorAll('[role=option]')].find(item => item.textContent.trim() !== before))
      const chosen = option.textContent.trim()
      option.click()
      await wait('the dropdown showing ' + chosen, () => trigger.textContent.trim() === chosen)`,
    each: `
      await restFolded()
      const header = conversation().querySelector('header')
      if (/已改为|本来就是/.test(header.innerText)) throw new Error('the header says: ' + header.innerText)`,
  },
  {
    id: 'B2-working',
    title: '在做的一轮：回复流到一半，形在写',
    act: `await fresh(); await say(${JSON.stringify(SLOW_ASK)}, '先读出旧文件里的每一项')`,
    each: `
      await restFolded()
      if (transcript().includes('删掉旧文件')) throw new Error('the held reply finished before the shot')
      // The end of the transcript in view: the deepest element that holds the last line streamed so far.
      const streamed = [...conversation().querySelectorAll('*')].findLast(item =>
        item.textContent.includes('先读出旧文件里的每一项'))
      streamed.scrollIntoView({ block: 'nearest' })
      await settle()`,
    leave: [
      () => releaseHeld(),
      `await wait('the held reply to finish', () => transcript().includes('删掉旧文件'))`,
    ],
  },
  {
    id: 'B4-tool-long',
    title: '长的工具输出：过程行展开着，几十行的结果在代码面里',
    act: `await openSession(${JSON.stringify(LONG_ASK)})`,
    each: `
      await restFolded()
      const line = await wait('the Shell call’s line', () =>
        [...conversation().querySelectorAll('[aria-expanded]')].find(item => item.textContent.includes('Shell')))
      if (line.getAttribute('aria-expanded') !== 'true') line.click()
      await wait('the call unfolded', () => line.getAttribute('aria-expanded') === 'true')
      await settle()
      line.scrollIntoView({ block: 'start' })
      await settle()`,
  },
  {
    id: 'B5-failed',
    title: '一轮失败了：失败的那一轮与它下面的通知',
    act: `await openSession('请总结')`,
    each: `
      await restFolded()
      const retry = await wait('the failure’s retry', () => byText('section[data-page=conversation]:not([hidden]) button', '重试'))
      retry.scrollIntoView({ block: 'nearest' })
      await settle()`,
  },
  {
    id: 'B9-background',
    title: '后台调用：「后台」页签里展开着，有输出与停止的进度',
    act: `await fresh(); await say(${JSON.stringify(BACKGROUND_ASK)}, '构建在后台跑着')`,
    each: ON_BACKGROUND,
    leave: `await closeSide()`,
  },
  {
    id: 'B10-loop-rest',
    fit: true,
    title: '环：没有工作在进行，画下一次会用的官方环，起点写着等你说话',
    act: `await openSession('请总结')`,
    each:
      ON_LOOP +
      `
      await wait('the start waiting for you', () =>
        conversation().querySelector('.omne-linemap [role=option][data-state=waiting]')?.textContent.includes('等你说话'))`,
    leave: `await closeSide()`,
  },
  {
    id: 'B11-loop-working',
    fit: true,
    title: '环：一轮在做，模型调用那一站亮着，取输入走过了',
    act: `await fresh(); await say(${JSON.stringify(SLOW_ASK)}, '先读出旧文件里的每一项')`,
    each:
      ON_LOOP +
      `
      await wait('a stop standing', () => conversation().querySelector('.omne-linemap [role=option][data-state=doing]') !== null)`,
    leave: [
      () => releaseHeld(),
      `await wait('the held reply to finish', () => transcript().includes('删掉旧文件'))`,
    ],
  },
  {
    id: 'B12-loop-children',
    fit: true,
    title: '环：派出去的 agent 在图下一个一行，在跑的缺省展开成它自己的线路',
    act: `await fresh(); await say(${JSON.stringify(DISPATCH_ASK)}, '它读完会告诉我')`,
    each:
      ON_LOOP +
      `
      await wait('a session sent out, running', () =>
        conversation().querySelector('.omne-session-child [data-loading-indicator]') !== null)
      await wait('its own line map, open', () =>
        conversation().querySelector('.omne-session-child [data-open=true] .omne-linemap [role=option][data-state=doing]') !== null)`,
    leave: [() => releaseHeld()],
  },
  {
    id: 'B13-loop-child-done',
    fit: true,
    title: '环：派出去的 agent 交回了报告，它那一行收着，写着做完了',
    act: `await rest()`,
    each:
      ON_LOOP +
      `
      await wait('the session sent out done', () =>
        conversation().querySelector('.omne-session-child .agent-loop-row')?.textContent.includes('做完了'))
      await wait('its row closed', () =>
        conversation().querySelector('.omne-session-child [data-expand]')?.getAttribute('data-open') === 'false')`,
    leave: `await closeSide()`,
  },
  {
    id: 'B14-carrier-running',
    fit: true,
    title: '承载会话：这一页是那张图，派 agent 的那一站在做，停止在头一行的右边',
    act: `await fresh(); await say(${JSON.stringify(WORKFLOW_ASK)}, '工作流在跑了')` + OPEN_CARRIER,
    each: `
      if (bubble() !== null) await closeSide()
      await wait('a stop at work on the graph', () =>
        conversation().querySelector('.omne-session-carrier .omne-linemap [role=option][data-state=doing]') !== null)
      await wait('the stop', () => byText('.omne-session-carrier-head button', '停止') !== undefined)
      await settle()`,
  },
  {
    id: 'B15-carrier-stopped',
    fit: true,
    title: '承载会话：按停止、确认之后，头上写被中断了，做完的与被停下的',
    act: `
      await press('.omne-session-carrier-head button', '停止')
      await wait('what stopping does', () => conversation().textContent.includes('在跑的节点都会停下'))
      await press('.omne-session-carrier-head button', '停止')
      await wait('interrupted', () => (${CARRIER_NOW}).includes('被中断了'))`,
    each: `
      if (bubble() !== null) await closeSide()
      await wait('the outcome first', () => (${CARRIER_NOW}).includes('被停下的'))
      await settle()`,
    leave: [() => releaseHeld()],
  },
  {
    id: 'B16-carrier-done',
    fit: true,
    title: '承载会话：工作流做完之后，图还在，点一站看交给它的与它交回的',
    act:
      `await fresh(); await say(${JSON.stringify(WORKFLOW_QUICK_ASK)}, '工作流在跑了')` +
      OPEN_CARRIER +
      `
      await wait('the workflow done', () => (${CARRIER_NOW}).includes('做完了'))
      const read = [...conversation().querySelectorAll('.omne-session-carrier .omne-linemap [role=option]')]
        .find(row => row.textContent.includes('read'))
      read.click()`,
    each: `
      if (bubble() !== null) await closeSide()
      await wait('what the stop was given and gave back', () =>
        conversation().querySelector('.omne-session-carrier-stop')?.textContent.includes('读一遍 README。'))
      await settle()`,
  },
  {
    id: 'B16b-child-way-back',
    title:
      '子会话的页：左栏里没有它这一行，选中的是它所属的那段会话；对话头的标题前有「回到上级对话」',
    widths: ['1440', '1100'],
    each: `
      if (bubble() !== null) await closeSide()
      await wait('the way back up in the header', () =>
        conversation().querySelector('header [aria-label="回到上级对话"]') !== null)
      await wait('the row the session belongs under, selected', () =>
        document.querySelector('.omne-session-item[aria-current=true]') !== null)
      if (document.querySelector('.omne-sessions [role=radiogroup]') !== null)
        throw new Error('the session list still draws tabs by relation')
      await settle()`,
  },
  {
    id: 'B16c-back-at-parent',
    title: '按「回到上级对话」：回到派它出去的那段会话，「环」里它那一行还在，能再进去',
    widths: ['1440', '1100'],
    act: `
      conversation().querySelector('header [aria-label="回到上级对话"]').click()
      await wait('the parent page, with no way further up', () =>
        conversation()?.querySelector('.omne-session-carrier') === null &&
        conversation()?.querySelector('header [aria-label="回到上级对话"]') === null)`,
    each:
      ON_LOOP +
      `
      await wait('the session it sent out, listed with its way in', () =>
        conversation().querySelector('.omne-session-child [aria-label="进入这个会话"]') !== null)
      await settle()`,
    leave: `await closeSide()`,
  },
  {
    id: 'B16d-title-menu',
    title: '对话头的「更多」：会话标识之后是「改标题」，排在「归档」前面',
    widths: ['1440', '1100'],
    each: `
      if (bubble() !== null) await closeSide()
      const more = await wait('the more button', () => conversation().querySelector('header [aria-label="更多"]'))
      more.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
      await wait('the rename in the menu', () => byText('[role=menu] [role=menuitem]', '改标题'))
      await settle()`,
    leave: `
      const menu = document.querySelector('[role=menu]')
      if (menu !== null) escape(menu)
      await wait('the menu to close', () => document.querySelector('[role=menu]') === null)`,
  },
  {
    id: 'B16e-title-field',
    title: '按「改标题」：菜单关上，标题原地换成输入框，里面是现在的标题、全选',
    widths: ['1440', '1100'],
    each: `
      if (bubble() !== null) await closeSide()
      if (conversation().querySelector('.omne-session-title-field') === null) {
        const more = await wait('the more button', () => conversation().querySelector('header [aria-label="更多"]'))
        more.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
        ;(await wait('the rename in the menu', () => byText('[role=menu] [role=menuitem]', '改标题'))).click()
      }
      const field = await wait('the title field, focused', () => {
        const found = conversation().querySelector('.omne-session-title-field')
        return found !== null && document.activeElement === found ? found : undefined
      })
      if (field.selectionStart !== 0 || field.selectionEnd !== field.value.length)
        throw new Error('the title in the field is not selected')
      await settle()`,
    leave: `
      const field = conversation().querySelector('.omne-session-title-field')
      if (field !== null) escape(field)
      await wait('the field to go', () => conversation().querySelector('.omne-session-title-field') === null)`,
  },
  {
    id: 'B16f-title-renamed',
    title: '回车之后：对话头与左栏那一行都是新名字',
    widths: ['1440', '1100'],
    act: `
      const more = await wait('the more button', () => conversation().querySelector('header [aria-label="更多"]'))
      more.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
      ;(await wait('the rename in the menu', () => byText('[role=menu] [role=menuitem]', '改标题'))).click()
      const field = await wait('the title field, focused', () => {
        const found = conversation().querySelector('.omne-session-title-field')
        return found !== null && document.activeElement === found ? found : undefined
      })
      fill(field, '读 README 的那次派发')
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await wait('the name in the header', () =>
        conversation().querySelector('header .omne-session-title')?.textContent === '读 README 的那次派发')
      await wait('the name on the row of the list', () =>
        document.querySelector('.omne-session-item[aria-current=true]')?.textContent.includes('读 README 的那次派发'))`,
    each: `
      if (bubble() !== null) await closeSide()
      await settle()`,
  },
  {
    id: 'B17-loop-motion',
    fit: true,
    title:
      '环：开着「环」说话，走过的线写一遍；派出去的 agent 说一句话，墨点沿干走下来（逐帧量这两样）',
    widths: ['1440'],
    sizes: ['medium'],
    act: [
      `await fresh()
      await say('在吗', '没有动别的设置')` +
        ON_LOOP +
        MOTION_START +
        `
      await say(${JSON.stringify(SLOW_ASK)}, '先读出旧文件里的每一项')
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches
      await wait('the model call at work', () => conversation().querySelector('.omne-linemap [role=option][data-state=doing]') !== null)
      if (!still)
        await wait('a line written once', () => window.__motion.events.some(event => event.what === 'line' && event.type === 'transitionend'))`,
      () => releaseHeld(),
      `await wait('the held reply to finish', () => transcript().includes('删掉旧文件'))
      await say(${JSON.stringify(SAY_ASK)}, '它会先打个招呼')
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches
      await wait('the word come down the trunk', () => still
        ? conversation().querySelector('.omne-session-children-drop') !== null
        : window.__motion.events.some(event => event.what === 'drop' && event.type === 'transitionend'))`,
      async walk => {
        const read = await run(walk.browser, MOTION_READ)
        writeFileSync(join(shots, 'B17-loop-motion.json'), `${JSON.stringify(read, null, 2)}\n`)
        const { lines, failed } = judgeMotion(read)
        for (const line of lines) print(line)
        if (failed) throw new Error('the line map moved off its clock')
      },
    ],
    each: ON_LOOP,
    leave: `await closeSide()`,
  },
  {
    id: 'T1-told',
    title: '一条强的通知：家旁的告知笺',
    widths: WIDE_ONLY,
    act: [ON_ASSETS, walk => tellStrong(walk.stack)],
    each: `
      await rest()
      await wait('the told note written', () => document.querySelector('.omne-told-note')?.dataset.ink === 'open')
      await settle()`,
  },
  {
    id: 'T1b-told-long',
    title: '一条长的强通知：告知笺按家下面、导航第一行上面的空地收住行数',
    widths: WIDE_ONLY,
    act: [ON_ASSETS, walk => sendOwnPost(walk.stack, 'visual-walk-told-long', TOLD_LONG)],
    each: [
      `
      await rest()
      await wait('the told note written', () => document.querySelector('.omne-told-note')?.dataset.ink === 'open')
      await settle()`,
      reportTold,
    ],
  },
  {
    id: 'C1-cards',
    title: '一批问询卡',
    tiers: true,
    act: `await openSession('有几件事要问我')`,
  },
  ...DECISION_SCENES,
  { id: 'C5-decisions', title: '待你决定', act: `await goTo('待你决定')` },
  {
    id: 'C6-notifications',
    title: '通知：一段对话一块，有卡等着的在前，不属于哪段对话的在后',
    tiers: true,
    act: [ON_ASSETS, seedInbox, `await goTo('通知')`],
  },
  {
    id: 'C6b-notifications-all',
    title: '通知的「全部」：各块摊开，已了结的在块的后面',
    tiers: true,
    act: [
      ON_ASSETS,
      seedInbox,
      `
      await goTo('通知')
      await press('section[data-page=notifications] [data-segment]', '全部')
      const heads = await wait('the blocks', () => {
        const found = [...document.querySelectorAll('section[data-page=notifications] .place-block-press')]
        return found.length >= 3 ? found : undefined
      })
      for (const head of heads) if (head.getAttribute('aria-expanded') === 'false') head.click()
      await wait('the settled ones', () => document.querySelector('.notification-settled'))`,
    ],
    leave: `await press('section[data-page=notifications] [data-segment]', '未了结')`,
  },
  { id: 'D1-search', title: '搜索', act: `await goTo('搜索')` },
  {
    id: 'D1b-search-found',
    title: '搜索：在种好的会话里搜到几条',
    act: [`await goTo('搜索')`, searchFor(SEARCH_FOUND, '.omne-search [data-glide-row]')],
    leave: searchFor('', null),
  },
  {
    id: 'D1c-search-nomatch',
    title: '搜索：没有匹配',
    act: [`await goTo('搜索')`, searchFor(SEARCH_NONE, '.omne-search .empty-state')],
    leave: searchFor('', null),
  },
  // Before the schedules are made, which the two scenes after it do: the tenant has none yet.
  {
    id: 'D2c-schedule-empty',
    title: '日程：还没有日程，阅读面的那一句就是这一页',
    act: `await goTo('日程')\n${SCHEDULES_READ}`,
  },
  {
    id: 'D2-schedule',
    title: '日程：列表，没有选中的，阅读面空闲的那一句',
    act: [seedSchedules, SCHEDULES_READ],
  },
  {
    id: 'D2b-schedule-selected',
    title: '日程：选中一条，阅读面是它的记录',
    act: [
      seedSchedules,
      `
      const row = await wait('the row ${SCHEDULE_OPENED}', () =>
        [...document.querySelectorAll('section[data-page=schedules] button')].find(button =>
          button.textContent.trim().startsWith(${JSON.stringify(SCHEDULE_OPENED)})))
      row.click()
      await wait('the record', () => document.querySelector('section[data-page=schedules] [aria-label="日程详情"]'))
      ${SCHEDULES_READ}`,
    ],
    leave: `byText('section[data-page=schedules] button', '回到列表')?.click()`,
  },
  { id: 'D3-calendar', title: '日历', act: ON_CALENDAR },
  {
    id: 'D3b-calendar-sources',
    title: '日历：第一份日历的「来源」打开，失败的来源是一张事实表',
    act: [
      ON_CALENDAR,
      `
      await press('#calendar-shipped .omne-disclosure-trigger', '来源')
      await wait('the sources open', () =>
        document.querySelector('#calendar-shipped .omne-disclosure-trigger[aria-expanded=true]'))`,
    ],
    leave: `await press('#calendar-shipped .omne-disclosure-trigger[aria-expanded=true]', '来源')`,
  },
  {
    id: 'D3c-calendar-day',
    title: '日历：查一天，结果是一张事实表',
    act: [
      ON_CALENDAR,
      `
      fill(document.querySelector('#calendar-lookup input[aria-label=日期]'), '2026-10-01')
      await press('#calendar-lookup button[type=submit]', '查')
      await wait('the day', () => document.querySelector('#calendar-lookup dl[aria-label=这一天]'))`,
    ],
  },
  { id: 'D4-assets', title: '资产', act: `await goTo('资产')` },
  {
    id: 'D4a-asset-tool',
    title: '资产 › 工具 › Shell：身份与管理区',
    act: onAsset('工具', 'Shell'),
  },
  {
    id: 'D4b-asset-tool-info',
    title: '资产 › 工具 › Shell：信息区的全貌',
    act: onAsset('工具', 'Shell'),
    each: `await restFolded(); ${TO_PORTRAIT}`,
  },
  {
    id: 'D4c-asset-agent',
    title: '资产 › 智能体 › coding：身份',
    act: onAsset('智能体', 'coding'),
  },
  {
    id: 'D4d-asset-agent-info',
    title: '资产 › 智能体 › coding：信息区的全貌',
    act: onAsset('智能体', 'coding'),
    each: `await restFolded(); ${TO_PORTRAIT}`,
  },
  {
    id: 'D4e-asset-skill',
    title: '资产 › 技能 › skill-authoring：身份',
    act: onAsset('技能', 'skill-authoring'),
  },
  {
    id: 'D4f-asset-skill-info',
    title: '资产 › 技能 › skill-authoring：信息区的全貌',
    act: onAsset('技能', 'skill-authoring'),
    each: `await restFolded(); ${TO_PORTRAIT}`,
  },
  {
    id: 'D4g-asset-trail',
    title: '从 coding 的全貌点进 Shell：工具条写来路',
    act: [
      onAsset('智能体', 'coding'),
      `
      const link = [...document.querySelectorAll('section[data-page=assets] [role=tabpanel]:not([hidden]) .assets-portrait button')]
        .find(button => button.textContent.trim().startsWith('Shell'))
      link.click()
      await wait('the page of Shell', () =>
        document.querySelector('section[data-page=assets] [role=tabpanel]:not([hidden]) .assets-asset .assets-asset-title')?.textContent === 'Shell')`,
    ],
  },
  { id: 'D6-settings', title: '设置', tiers: true, act: `await goTo('设置')` },
  {
    id: 'D6b-settings-long-choices',
    title: '设置：档名很长的分段控件',
    act: `await goTo('设置')`,
    each: `await restFolded()
      const title = await wait('the examiner row', () =>
        [...document.querySelectorAll('section[data-page=settings] .assets-setting-title')].find(item =>
          item.textContent === '查验用的定义与型号'))
      title.scrollIntoView({ block: 'center' })
      await sleep(100)`,
  },
  { id: 'D9-usage', title: '用量', act: `await goTo('用量')` },
  // The fold shows only where the side docks: in the 1440 window at the two smaller text sizes.
  ...tipScenes('T2-tip-side-fold', '侧边区的收起钮的提示', {
    sizes: ['small', 'medium'],
    act: `await openSession('请总结')`,
    ready: `await rest(); await openSide()`,
    find: `document.querySelector('section[data-page=conversation]:not([hidden]) .omne-session-side [aria-label="收起侧边区"]')`,
    leave: `await closeSide()`,
  }),
  ...tipScenes('T3-tip-usage-more', '用量面板顶上 ⋯ 的提示', {
    act: `await openSession('请总结')`,
    ready: `await rest(); await openSide()`,
    find: `document.querySelector('section[data-page=conversation]:not([hidden]) .omne-session-side [aria-label="更多操作"]')`,
    leave: `await closeSide()`,
  }),
  ...tipScenes('T4-tip-background-stop', '后台调用的停止钮的提示', {
    act: `await fresh(); await say(${JSON.stringify(BACKGROUND_ASK)}, '构建在后台跑着')`,
    ready: ON_BACKGROUND,
    find: `document.querySelector('section[data-page=conversation]:not([hidden]) .omne-session-side [aria-label="停止"]')`,
    leave: `await closeSide()`,
  }),
  {
    id: 'K1-specimen',
    title: '共用件的样张',
    tiers: true,
    specimen: true,
  },
  {
    id: 'K2-specimen-linemap',
    title: '样张的线路表：官方环的五种状态与回程道；各跑一份的体、份数与结局、回路写「回 n/上限」',
    onSpecimen: true,
    act: [
      walk => navigate(walk.browser, `${walk.stack.origin}specimen/index.html`),
      `await wait('the specimen with its line maps', () =>
        document.querySelectorAll('[data-specimen=ready] .omne-linemap').length === 2)`,
    ],
    each: `
      const family = [...document.querySelectorAll('.specimen-family')].find(item =>
        item.querySelector('h2')?.textContent.trim() === '线路表')
      family.scrollIntoView({ block: 'start' })
      await settle()`,
    leave: LEAVE_SPECIMEN,
  },
]

const BREAKS = [undefined, 'login', 'server']

async function apply(browser, { theme, width, size }) {
  await browser.send('Emulation.setDeviceMetricsOverride', {
    width: width.width,
    height: width.height,
    deviceScaleFactor: scale,
    mobile: false,
  })
  await browser.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-color-scheme', value: theme },
      { name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' },
    ],
  })
  await evaluate(
    browser,
    `(async () => {
      const root = document.documentElement
      const want = ${JSON.stringify(size)}
      // Through the app's own keys (⌘0, then ⌘= or ⌘-), so its size setting and the appearance menu know it too.
      const mac = /Mac/.test(navigator.platform)
      const press = key => window.dispatchEvent(new KeyboardEvent('keydown',
        { key, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }))
      press('0')
      const steps = ['small', 'medium', 'large', 'reading'].indexOf(want) - 1
      for (let step = 0; step < Math.abs(steps); step++) press(steps > 0 ? '=' : '-')
      if ((root.dataset.size ?? 'medium') !== want) {
        // A page without the app's size keys (the specimen): set the size on the root itself.
        if (want === 'medium') delete root.dataset.size
        else root.dataset.size = want
        try {
          const was = JSON.parse(localStorage.getItem('omne.visual') ?? 'null')
          const preferences = { ...was?.preferences, size: want }
          const t = Math.max(Date.now(), (was?.stamp?.t ?? -1) + 1)
          localStorage.setItem('omne.visual', JSON.stringify({ version: 1, stamp: { t, id: 'walk' }, preferences }))
        } catch {}
      }
      await document.fonts.ready
      await new Promise(resolve => setTimeout(resolve, 450))
      return root.dataset.theme
    })()`,
  )
}

async function perform(walk, steps) {
  const all = steps === undefined ? [] : Array.isArray(steps) ? steps : [steps]
  for (const step of all) {
    if (typeof step === 'function') await step(walk)
    else await run(walk.browser, `${step}\n return true`)
  }
}

function combinations(windows, scene) {
  const tiers = ['medium', ...sizes.filter(size => size !== 'medium')].filter(
    size => scene.sizes?.includes(size) ?? true,
  )
  const out = []
  for (const theme of themes)
    for (const width of windows) for (const size of tiers) out.push({ theme, width, size })
  return out
}

/**
 * FE-I37, run in the page: every shown candidate (an element with `data-control`, and a segmented control's track and
 * thumb, which have none; not `display: none`, not hidden, not under `aria-hidden`, the thumb's own decorative one
 * aside) with its border box, borders, shadow and ring room, and every ancestor that clips it, the nearest
 * first. Which of them are raised and which are cut is the judge's (tests/support/raised-edges.ts).
 */
function readControls() {
  const px = value => Number.parseFloat(value) || 0
  const round = value => Math.round(value * 100) / 100
  const boxOf = (x, y, width, height) => ({
    x: round(x),
    y: round(y),
    width: round(width),
    height: round(height),
  })
  const classes = element =>
    (typeof element.className === 'string' ? element.className : '').split(/\s+/).filter(Boolean)
  const nameOf = element => {
    const all = classes(element)
    const own = all.filter(name => /^(?:omne|shell)-/.test(name))
    const tag = element.tagName.toLowerCase()
    if (own.length > 0) return `${tag}${own.map(name => `.${name}`).join('')}`
    if (element.dataset.variant !== undefined)
      return `${tag}[data-variant=${element.dataset.variant}]`
    return `${tag}${all
      .slice(0, 4)
      .map(name => `.${name}`)
      .join('')}`
  }
  const labelOf = element => {
    if (element.matches('[data-segmented-thumb]')) {
      const track = element.closest('[data-slot="segmented"]')
      const chosen = track?.querySelector('[data-segment][aria-pressed="true"]')
      const words = `${track?.getAttribute('aria-label') ?? ''} ${chosen?.textContent ?? ''}`
      return `${words.replace(/\s+/g, ' ').trim()} [data-segmented-thumb]`
    }
    const labelledBy = (element.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map(id => document.getElementById(id)?.textContent ?? '')
      .join(' ')
    const words = [
      element.getAttribute('aria-label'),
      labelledBy,
      element.textContent,
      element.getAttribute('title'),
      element.getAttribute('placeholder'),
      element.getAttribute('name'),
    ]
      .map(text => (text ?? '').replace(/\s+/g, ' ').trim())
      .find(text => text !== '')
    return [words?.slice(0, 60), nameOf(element)].filter(Boolean).join(' ')
  }
  /** An ancestor holds a fixed descendant's containing block (and so clips it) when it transforms or contains. */
  const holdsFixed = style =>
    style.transform !== 'none' ||
    style.perspective !== 'none' ||
    style.filter !== 'none' ||
    style.backdropFilter !== 'none' ||
    style.containerType !== 'normal' ||
    /\b(?:paint|layout|strict|content)\b/.test(style.contain) ||
    /\b(?:transform|perspective|filter)\b/.test(style.willChange)
  const clippersOf = element => {
    const found = []
    let position = getComputedStyle(element).position
    for (
      let at = element.parentElement;
      at !== null && at !== document.body;
      at = at.parentElement
    ) {
      const style = getComputedStyle(at)
      if (style.display === 'contents') continue
      const contains =
        position === 'fixed'
          ? holdsFixed(style)
          : position === 'absolute'
            ? style.position !== 'static' || holdsFixed(style)
            : true
      if (!contains) continue
      position = style.position
      const axis = (overflow, scroll, size, client) =>
        overflow === 'visible'
          ? undefined
          : {
              overflow,
              position: round(scroll),
              size,
              client,
              clipMargin: px(/(-?[\d.]+)px/.exec(style.overflowClipMargin)?.[1] ?? '0'),
            }
      const x = axis(style.overflowX, at.scrollLeft, at.scrollWidth, at.clientWidth)
      const y = axis(style.overflowY, at.scrollTop, at.scrollHeight, at.clientHeight)
      if (x === undefined && y === undefined) continue
      const box = at.getBoundingClientRect()
      const [top, right, bottom, left] = [
        style.borderTopWidth,
        style.borderRightWidth,
        style.borderBottomWidth,
        style.borderLeftWidth,
      ].map(px)
      const barY = Math.max(0, at.offsetWidth - at.clientWidth - Math.round(left + right))
      const barX = Math.max(0, at.offsetHeight - at.clientHeight - Math.round(top + bottom))
      found.push({
        name: nameOf(at),
        box: boxOf(
          box.left + left,
          box.top + top,
          box.width - left - right - barY,
          box.height - top - bottom - barX,
        ),
        ...(x === undefined ? {} : { x }),
        ...(y === undefined ? {} : { y }),
      })
    }
    return found
  }
  const THUMB = '[data-segmented-thumb]'
  return [...document.querySelectorAll(`[data-control], [data-slot="segmented"], ${THUMB}`)]
    .filter(
      element =>
        element.getClientRects().length > 0 &&
        element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        (element.matches(THUMB) ? element.parentElement : element)?.closest(
          '[aria-hidden="true"]',
        ) === null,
    )
    .map(element => {
      const style = getComputedStyle(element)
      const box = element.getBoundingClientRect()
      const ringRoom =
        px(style.getPropertyValue('--omne-ring-room')) ||
        px(style.getPropertyValue('--omne-ring-width')) +
          px(style.getPropertyValue('--omne-ring-offset'))
      return {
        control:
          element.dataset.control ?? (element.matches(THUMB) ? 'segmented-thumb' : 'segmented'),
        label: labelOf(element),
        box: boxOf(box.left, box.top, box.width, box.height),
        borders: ['Top', 'Right', 'Bottom', 'Left'].map(
          side =>
            `${style[`border${side}Width`]} ${style[`border${side}Style`]} ${style[`border${side}Color`]}`,
        ),
        boxShadow: style.boxShadow,
        ringRoom,
        clippers: clippersOf(element),
      }
    })
}

/** Every shot's raised controls and cuts, written to raised-edges.json in the shots folder after each shot. */
const edgeShots = []
const edgeCuts = () => edgeShots.reduce((sum, shot) => sum + shot.violations.length, 0)

async function checkEdges(browser, file, scene, { theme, width, size }) {
  const { raised, violations } = raisedEdges(await evaluate(browser, `(${readControls})()`))
  edgeShots.push({
    shot: file.slice(shots.length + 1),
    scene: scene.id,
    theme,
    width: `${width.width}x${width.height}`,
    size,
    violations,
    raised,
  })
  writeFileSync(
    join(shots, 'raised-edges.json'),
    `${JSON.stringify({ cuts: edgeCuts(), shots: edgeShots }, null, 2)}\n`,
  )
  for (const cut of violations)
    print(`CUT ${cut.control} "${cut.label}" by ${cut.clipper}: ${cut.side} ${cut.short}px`)
}

async function shootScene(walk, scene, done) {
  const { browser } = walk
  const windows = widths.filter(width => scene.widths?.includes(width.name) ?? true)
  for (const width of widths) if (!windows.includes(width)) print(`SKIP ${scene.id} ${width.name}`)
  if (windows.length === 0) return
  await apply(browser, { theme: themes[0], width: WAY_IN, size: 'medium' })
  await perform(walk, scene.act)
  await pause(INK_DRY_MS)
  for (const combination of combinations(windows, scene)) {
    await apply(browser, combination)
    await perform(walk, scene.each ?? (scene.specimen ? undefined : 'await restFolded()'))
    if (scene.each !== undefined) await pause(INK_DRY_MS)
    const suffix = combination.size === 'medium' ? '' : `-${combination.size}`
    const file = join(
      shots,
      `${scene.id}-${combination.theme}-${combination.width.name}${suffix}.png`,
    )
    await screenshot(browser, file)
    const sideways = await evaluate(
      browser,
      'document.documentElement.scrollWidth - document.documentElement.clientWidth',
    )
    print(`SHOT ${file} sideways ${sideways}px`)
    await checkEdges(browser, file, scene, combination)
    if (scene.fit === true) {
      const problems = await run(browser, LINEMAP_FIT)
      print(`FIT ${file} ${problems.length}`)
      for (const problem of problems) print(`  ${problem}`)
      if (problems.length > 0) process.exitCode = 1
    }
    done.push(file)
  }
  await perform(walk, scene.leave)
}

/** One scene; its failure is printed, shot and counted in the exit code, and the walk goes on to the next scene. */
async function attempt(walk, scene, done) {
  try {
    await shootScene(walk, scene, done)
    print(`SCENE ${scene.id}`)
  } catch (failure) {
    print(`FAILED ${scene.id}: ${failure instanceof Error ? failure.message : String(failure)}`)
    await screenshot(walk.browser, join(shots, `${scene.id}-failed.png`)).catch(() => {})
    await perform(walk, scene.leave).catch(() => {})
    process.exitCode = 1
  }
}

async function buildSpecimen() {
  const outDir = mkdtempSync(join(tmpdir(), 'visual-walk-specimen-'))
  const root = fileURLToPath(new URL('./specimen/', import.meta.url))
  await build({
    root,
    base: '/specimen/',
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    build: {
      outDir,
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      assetsInlineLimit: 0,
      rollupOptions: { input: [join(root, 'index.html'), join(root, 'ink.html')] },
    },
  })
  return outDir
}

async function navigate(browser, url) {
  const loaded = new Promise(resolve => {
    const off = browser.on('Page.loadEventFired', () => {
      off()
      resolve()
    })
  })
  await browser.send('Page.navigate', { url })
  await loaded
}

async function openSpecimen(browser, origin, page = 'index.html') {
  await navigate(browser, `${origin}specimen/${page}`)
  await run(
    browser,
    `await wait('the specimen', () => document.querySelector('[data-specimen=ready]'))`,
  )
}

/** The app itself, signed in with the walk's account: seeded the first time, back on the app page after that. */
async function enterApp(walk) {
  const { browser, stack } = walk
  if ((await evaluate(browser, 'location.pathname')).startsWith('/specimen/'))
    await navigate(browser, stack.origin)
  if (!walk.seeded) {
    await apply(browser, { theme: themes[0], width: WAY_IN, size: 'medium' })
    await seed(browser)
    walk.seeded = true
    print('seeded the acceptance data')
    return
  }
  await run(browser, `await wait('the sidebar', () => document.querySelector('.shell-sidebar'))`)
}

async function specimenViolations(browser) {
  const seen = await evaluate(browser, 'window.specimenWalk?.violations ?? []')
  print(`POLICY specimen: ${seen.length === 0 ? 'no violations' : seen.join('; ')}`)
  if (seen.length > 0) process.exitCode = 1
}

async function recordSeries(walk, name) {
  const { browser, stack } = walk
  const series = SERIES[name]
  if (series === undefined) throw new Error(`no series ${name}`)
  for (const theme of themes) {
    const folder = join(shots, `${name}-${theme}${reduced ? '-reduced' : ''}`)
    const window = series.width ?? widths[0]
    await apply(browser, { theme, width: window, size: 'medium' })
    if (series.app) await enterApp(walk)
    else await openSpecimen(browser, stack.origin, series.page)
    await series.prepare?.(browser, run)
    const frames = await record(browser, folder, started => series.act(browser, run, started), {
      lasting: series.lasting,
      clip: series.clip,
      pixels: { width: window.width * scale, height: window.height * scale },
    })
    const timings = await series.measure?.(browser, run)
    writeFileSync(join(folder, 'timings.json'), `${JSON.stringify(timings ?? {}, null, 2)}\n`)
    print(
      `SERIES ${name} ${theme}: ${frames.length} frames  ${JSON.stringify(timings ?? {})}  [${folder}]`,
    )
  }
}

async function main() {
  mkdirSync(shots, { recursive: true })
  if (args.includes('--list')) {
    for (const scene of SCENES)
      print(
        `scene ${scene.id}${scene.tiers ? ' ※' : ''}  ${scene.title}${scene.widths === undefined ? '' : `  [${scene.widths.join(', ')}]`}`,
      )
    for (const [name, series] of Object.entries(SERIES)) print(`series ${name}  ${series.title}`)
    return
  }
  const wanted = new Set(list('--scenes', SCENES.map(scene => scene.id).join(',')))
  const seriesWanted = list('--series', '')
  const specimenWanted =
    seriesWanted.some(name => SERIES[name]?.app !== true) ||
    (seriesWanted.length === 0 &&
      SCENES.some(item => (item.specimen || item.onSpecimen) && wanted.has(item.id)))
  const specimenRoot = specimenWanted ? await buildSpecimen() : undefined
  const stack = await startStack({
    answer,
    pageRoot: new URL('../dist/release/page/', import.meta.url).pathname,
    specimenRoot,
  })
  const profile = mkdtempSync(join(tmpdir(), 'visual-walk-chrome-'))
  let chrome
  let browser
  try {
    chrome = await startChrome(profile, scale)
    browser = await devtools(chrome.port)
    await browser.send('Page.enable')
    await browser.send('Page.navigate', { url: stack.origin })
    const walk = { browser, stack, seeded: false }
    const done = []
    if (seriesWanted.length > 0) {
      for (const name of seriesWanted) await recordSeries(walk, name)
      return
    }
    for (const scene of SCENES.filter(item => item.before && wanted.has(item.id)))
      await attempt(walk, scene, done)
    const signedIn = SCENES.filter(
      item => !item.before && !item.specimen && wanted.has(item.id),
    ).sort((a, b) => BREAKS.indexOf(a.breaks) - BREAKS.indexOf(b.breaks))
    if (signedIn.some(scene => !scene.onSpecimen)) await enterApp(walk)
    for (const [at, scene] of signedIn.entries()) {
      await attempt(walk, scene, done)
      if (scene.breaks === 'login' && at < signedIn.length - 1) {
        await signInAgain(browser)
        print('signed in again')
      }
    }
    const specimen = SCENES.find(item => item.specimen && wanted.has(item.id))
    if (specimen !== undefined) {
      await openSpecimen(browser, stack.origin)
      await shootScene(walk, specimen, done)
      await specimenViolations(browser)
      print(`SCENE ${specimen.id}`)
    }
    print(`shots: ${done.length} in ${shots}`)
  } catch (failure) {
    print(`failed: ${failure instanceof Error ? failure.message : String(failure)}`)
    if (browser !== undefined) await screenshot(browser, join(shots, 'failed.png')).catch(() => {})
    writeFileSync(join(shots, 'server-stderr.log'), stack.server.stderr())
    writeFileSync(join(shots, 'host.log'), `${stack.hostLog.join('\n')}\n`)
    process.exitCode = 1
  } finally {
    browser?.close()
    stopChrome(chrome)
    releaseHeld()
    await stack.stop()
    rmSync(profile, { recursive: true, force: true })
    if (specimenRoot !== undefined) rmSync(specimenRoot, { recursive: true, force: true })
  }
  if (seriesWanted.length > 0) return
  if (edgeCuts() > 0) process.exitCode = 1
  print(
    `raised edges: ${edgeCuts()} cut(s) in ${edgeShots.length} shot(s), ${join(shots, 'raised-edges.json')}`,
  )
}

await main()
process.exit(process.exitCode ?? 0)
