// What the live call journeys share: a fresh deployment with gpt-live-1.1 turned on and keyed, the desktop app
// of the test profile hearing one WAV as its microphone, a `coding` session the person opened in the app, and the
// call as the person makes it there. Facts are read through the CLI and the protocols of the same person.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brief } from './common.mjs'
import { expect, openDesk, signIn } from './desk.mjs'
import { TREE, sleep } from './lib.mjs'
import { historyOf, sessionIds } from './scenario.mjs'
import { speechWav } from './voice.mjs'

export const LIVE = 'gpt-live-1.1'
const SHOTS = process.env.LV_SHOTS ?? join(TREE, 'tmp/live-line/shots/304')
const CALLS = process.env.LV_CALLS ?? join(TREE, 'tmp/live-line/logs/304/calls.md')
const key = process.env.GPT_LIVE_API_KEY ?? ''
delete process.env.GPT_LIVE_API_KEY
/** The key this process was given, for a helper of the same process that calls the upstream itself. */
export const liveKey = () => key

const tenantOf = d => {
  const { tenantId } = JSON.parse(d.read('omne-home/login.json'))
  return typeof tenantId === 'string' ? tenantId : JSON.stringify(tenantId)
}

/** Turns gpt-live-1.1 on for the tenant and gives the key by standard input; answers the model as listed after. */
async function keyLive(d) {
  if (key === '') throw new Error('this process has no GPT_LIVE_API_KEY')
  const on = d.omne([
    'setting',
    'set',
    'model-provider:openai',
    'model-switches',
    '--value',
    JSON.stringify({ live: { [LIVE]: true } }),
  ])
  d.step(`打开 ${LIVE} 的开关：退出 ${String(on.status)}`)
  // The secret goes in by standard input; nothing of this command is recorded but its exit code.
  const keyed = spawnSync(
    process.execPath,
    [d.cliBin(), 'setting', 'set', 'model-provider:openai', 'apiKey'],
    { env: d.env(), cwd: d.dir, input: `${key}\n`, encoding: 'utf8' },
  )
  d.step(`给密钥：退出 ${String(keyed.status)}`)
  const models =
    (await d.call('model/v1', 'list-models', { kind: 'live' }, { revision: 5 })).json?.body
      ?.models ?? []
  const model = models.find(each => each.route.endsWith(LIVE))
  if (model?.selectable !== true || model?.credential !== 'available')
    throw new Error(`${LIVE} is not selectable: ${brief(model ?? null)}`)
}

/**
 * Deploys, keys the live model, opens the app hearing `script` once, signs in and opens a `coding` session.
 * `setup` runs on the deployment before the app opens: what an operator does to it first.
 */
export async function prepare(d, journeyId, script, { loop = false, setup } = {}) {
  await d.up()
  await keyLive(d)
  await setup?.(d)
  // No script: the microphone is given in the page (persona.mjs), not by a WAV.
  let voice
  if (script === null) delete process.env.OMNE_TEST_AUDIO_WAV
  else {
    const wav = d.file('voice.wav')
    voice = speechWav(script, wav)
    d.step(
      `人的声音 ${voice.seconds.toFixed(1)} 秒：${voice.said.map(s => `${s.from.toFixed(1)}–${s.to.toFixed(1)} s「${s.text}」`).join('；')}`,
    )
    process.env.OMNE_TEST_AUDIO_WAV = loop ? wav : `${wav}%noloop`
  }
  const desk = await openDesk(d, 'desk')
  const page = desk.page
  const shots = join(SHOTS, journeyId)
  mkdirSync(shots, { recursive: true })
  let shot = 0
  const snap = async label => {
    shot += 1
    const path = join(shots, `${String(shot).padStart(2, '0')}-${label}.png`)
    await page.screenshot({ path })
    d.record(`  - 截图 \`${path}\``)
  }
  await signIn(d, page)
  await snap('signed-in')
  const before = sessionIds(d)
  await page.getByRole('button', { name: '新建会话' }).click()
  await expect(callButton(page)).toBeVisible({ timeout: 30_000 })
  let id
  for (let turn = 0; turn < 30 && id === undefined; turn += 1) {
    id = [...sessionIds(d)].find(each => !before.has(each))
    if (id === undefined) await sleep(1000)
  }
  if (id === undefined) throw new Error('the app made no session')
  writeFileSync(d.file('main.id'), id)
  d.step(`人点「新建会话」：会话 \`${id}\``)
  await snap('new-session')
  return { desk, page, snap, id, tenant: tenantOf(d), voice }
}

export const history = d => historyOf(d, 'main')
export const terminals = text => text.match(/^#\d+ run\.terminal:[^\n]*/gmu) ?? []

/** Waits until the main session has `count` ended runs. */
export async function ended(d, count, minutes = 6) {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await sleep(3000))
    if (terminals(history(d)).length >= count) return true
  return false
}

/** 通话 in the composer's row: exact, so the transcript's head and the stop that names the call do not match. */
export const callButton = page =>
  page
    .locator('[data-omne-part="session.composer"]')
    .getByRole('button', { name: '通话', exact: true })

export const loopOf = async (d, session) =>
  (await d.call('session/v1', 'read-loop-selection', { session }, { revision: 9 })).json?.body?.loop

/** The person types `text` in the open session and sends it. */
export async function type(page, text) {
  const box = page.getByRole('combobox', { name: '输入消息' })
  await box.fill(text)
  await box.press('Enter')
}

/** The lines of the call transcripts on the page, in order: `{ role, text }`, the words without the moment or who. */
export async function transcript(page) {
  return page.locator('section[aria-label="通话转写"] li[data-role]').evaluateAll(items =>
    items.map(item => ({
      role: item.dataset.role,
      text: (item.querySelector('.omne-call-words')?.textContent ?? '').trim(),
    })),
  )
}

/**
 * The person presses 通话 and the call runs until `until(lines)` holds or `seconds` pass, then hangs up.
 * Answers what was seen: when the microphone came on, each new line of the transcript and when, the ending.
 */
export async function callAndHangUp(
  d,
  page,
  snap,
  {
    seconds,
    until = () => false,
    settleMs = 5000,
    label,
    onConnected = async () => undefined,
    onTick = async () => undefined,
    onPressed = async () => undefined,
    connectMs = 60_000,
  },
) {
  const pressed = Date.now()
  const started = new Date(pressed).toISOString()
  await callButton(page).click()
  d.step(`人按「通话」（${label}）`)
  const mic = page.getByRole('img', { name: '麦克风开着' })
  await onPressed()
  await expect(mic).toBeVisible({ timeout: connectMs })
  const micMs = Date.now() - pressed
  d.step(`麦克风开着：按下之后 ${String(micMs)} ms`)
  await snap(`${label}-connected`)
  await onConnected()
  const lines = []
  // The transcripts of earlier calls stay on the page: only the lines after them are this call's.
  const earlier = (await transcript(page)).length
  let seen = earlier
  let shotMid = false
  let matched
  // When the page was first seen without the microphone, while nobody had pressed hang up.
  let offMs = null
  while (Date.now() - pressed < seconds * 1000) {
    const now = await transcript(page)
    for (const line of now.slice(seen)) {
      const at = Date.now() - pressed
      lines.push({ ...line, at })
      d.step(`  字幕 +${(at / 1000).toFixed(1)} s ${line.role}：${line.text}`)
    }
    seen = Math.max(seen, now.length)
    if (!shotMid && lines.some(line => line.role === 'assistant')) {
      shotMid = true
      await snap(`${label}-talking`)
    }
    await onTick(Date.now() - pressed)
    if (matched === undefined && until(lines)) matched = Date.now()
    if (matched !== undefined && Date.now() - matched > settleMs) break
    if (!(await mic.isVisible())) {
      offMs = Date.now() - pressed
      break
    }
    await sleep(250)
  }
  const final = (await transcript(page)).slice(earlier)
  await snap(`${label}-before-hang-up`)
  const hangUp = page.getByRole('button', { name: '挂断', exact: true })
  const pressedHangUp = await hangUp.isVisible()
  if (pressedHangUp) await hangUp.click()
  await expect(mic).toBeHidden({ timeout: 20_000 })
  const closed = Date.now()
  const talked = (closed - pressed - micMs) / 1000
  d.step(
    `${pressedHangUp ? '人按「挂断」' : '没有人按挂断，通话自己结束'}：按下到麦克风熄 ${((closed - pressed) / 1000).toFixed(1)} s，接通着 ${talked.toFixed(1)} s`,
  )
  await snap(`${label}-hung-up`)
  appendFileSync(
    CALLS,
    `| ${d.dir.split('/').at(-1)} ${label} | ${started} | ${new Date(closed).toISOString()} | ${((closed - pressed) / 1000).toFixed(1)}（接通着 ${talked.toFixed(1)}） |\n`,
  )
  return { micMs, lines, final, seconds: (closed - pressed) / 1000, talked, pressedHangUp, offMs }
}

/** Polls the loop the session stands at until it is not `live` or `seconds` pass; answers the last read and when. */
export async function loopAfter(d, session, seconds = 30) {
  const from = Date.now()
  let loop
  for (const end = from + seconds * 1000; Date.now() < end; await sleep(1000)) {
    loop = await loopOf(d, session)
    if (loop !== 'live') break
  }
  return { loop, ms: Date.now() - from }
}

/** Keeps the history of the main session in the run directory as `<name>.history.txt`. */
export function keepHistory(d, name = 'main') {
  const text = history(d)
  writeFileSync(d.file(`${name}.history.txt`), text)
  const reminders = text.match(/^#\d+ message\.system_reminder: Live call[^\n]*/gmu) ?? []
  const said = reminders.filter(line => / said/u.test(line))
  d.step(
    `通话提醒 ${String(reminders.length)} 条，其中说的话 ${String(said.length)} 条；派发失败 finish-without-content ${String((text.match(/finish-without-content/gu) ?? []).length)} 处`,
  )
  return text
}

/** What one side said on the call, the pieces joined: the reader-only name and the time are left out. */
export const saidBy = (lines, role) =>
  lines
    .filter(line => line.role === role)
    .map(line => line.text.replace(/^(Agent|你)\d+:\d+/u, ''))
    .join('')
