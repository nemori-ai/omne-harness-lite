// Watching video with any model that takes images, in the desktop app, filmed: Claude reads a video through the
// Video tool, the same session moves to GPT-6.3 direct which reads it natively, and the agent opens a video of
// its own workspace and reads it. The two keys come from this process's environment and go to setup and to the
// CLI by standard input only.
// usage: L_TREE=<tree> OMNE_FFMPEG=<ffmpeg> OMNE_FFPROBE=<ffprobe> DEMO_CLIP=<mp4> \
//   node --env-file=<.env> demo-media-perception.mjs <run dir>
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk, signIn } from './desk.mjs'
import { startFilm } from './film.mjs'
import { journey, sleep } from './lib.mjs'
import { callsIn, sessionIds, tenantOf } from './scenario.mjs'

const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
const openAiKey = process.env.GPT_LIVE_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.GPT_LIVE_API_KEY

const CLAUDE = 'claude-opus-5.5'
const DIRECT = 'gpt-6.3-astra'
const WATCH = '看一下这段视频：发生了什么？这一分是谁赢的？说说你看了哪几秒、怎么看的。'
const FOLLOW = '换你接着看同一段视频：最后一拍是谁打的、落在哪里、是第几秒？说说你读了哪几秒。'
const OWN =
  '工作区里有一段剪好的片子「成片.mp4」。打开它完整看一遍，告诉我片子里发生了什么，画面有没有不连贯的地方。'
// The clip is a point of tennis; a model may answer in either language.
const TENNIS = /网球|球|tennis|rally|court/iu

/** Turns the direct model on and gives OpenAI's key, the way an operator does with the CLI. */
async function keyDirect(d) {
  for (let turn = 0; turn < 20; turn += 1) {
    const on = d.omne([
      'setting',
      'set',
      'model-provider:openai',
      'model-switches',
      '--value',
      JSON.stringify({ llm: { [DIRECT]: true } }),
    ])
    if (on.status === 0) break
    await sleep(1000)
  }
  const keyed = spawnSync(
    process.execPath,
    [d.cliBin(), 'setting', 'set', 'model-provider:openai', 'apiKey'],
    { env: d.env(), cwd: d.dir, input: `${openAiKey}\n`, encoding: 'utf8' },
  )
  d.step(`直连的开关与密钥：退出 ${String(keyed.status)}`)
  return (await d.call('model/v1', 'list-models', {}, { revision: 6 })).json?.body?.models ?? []
}

/** Picks the model of the open session in its heading, by the name the picker shows. */
async function pick(page, name) {
  await page.getByRole('combobox', { name: '模型' }).click()
  await sleep(3500)
  await page.getByRole('option', { name }).first().click()
  await sleep(1500)
}

/** Scrolls the last reply from its top to its end at a pace a person can read, then holds on it. */
async function readThrough(page) {
  const reply = page.locator('.omne-message[data-role=assistant]').last()
  await reply.evaluate(element => element.scrollIntoView({ block: 'start' }))
  const box = await reply.boundingBox()
  if (box !== null) await page.mouse.move(box.x + box.width / 2, 420)
  await sleep(3000)
  for (let step = 0; step < 40; step += 1) {
    const before = await reply.evaluate(element => element.getBoundingClientRect().bottom)
    if (before < 760) break
    await page.mouse.wheel(0, 110)
    await sleep(900)
  }
  await sleep(4000)
}

/** The session made since `before`, and how many of its logged calls are `tool` (a tool, or a tool and its command); keeps the log. */
function logged(d, before, tool, name) {
  const id = [...sessionIds(d)].find(each => !before.has(each))
  if (id === undefined) throw new Error(`no session was made for ${name}`)
  const read = d.omne(['read-history', '--session', id, '--tenant', tenantOf(d)])
  if (read.status !== 0) throw new Error(`read-history of ${name}: ${read.stderr.slice(0, 300)}`)
  const text = read.stdout
  writeFileSync(d.file(`${name}.history.txt`), text)
  return callsIn(text).filter(call => call === tool || call.startsWith(`${tool} `)).length
}

/** Opens each call of a tool on the page, so what the model asked for shows on film. */
async function openCalls(page, tool) {
  const rows = page.getByRole('button', { name: new RegExp(`^${tool}`, 'u') })
  const count = await rows.count()
  for (let at = 0; at < count; at += 1) {
    const row = rows.nth(at)
    await row.scrollIntoViewIfNeeded().catch(() => undefined)
    await row.click().catch(() => undefined)
    await sleep(2500)
  }
  await sleep(2000)
  return count
}

/** Attaches `file` when given, asks `text`, and waits for the turn to end; answers the last reply. */
async function ask(page, film, file, text) {
  if (file !== null) {
    await page.locator('input[type=file][aria-label=选择附件]').setInputFiles(file)
    await sleep(1500)
  }
  await page.getByRole('textbox', { name: '输入消息' }).fill(text)
  await sleep(800)
  await page.getByRole('button', { name: '发送' }).click()
  const stop = page.getByRole('button', { name: '停止', exact: true })
  await expect(stop).toBeVisible({ timeout: 60_000 })
  film.fast(6)
  await expect(stop).toHaveCount(0, { timeout: 900_000 })
  film.fast(1)
  await sleep(2500)
  return (await page.locator('.omne-message[data-role=assistant]').last().innerText()).trim()
}

if (process.argv[1] === import.meta.filename)
  await journey('demo-media-perception', '收图片的型号都能看视频', async d => {
    if (openRouterKey === '' || openAiKey === '')
      throw new Error('this process has no OPENROUTER_API_KEY or GPT_LIVE_API_KEY')
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail.slice(0, 400)}）` : ''}`)
    }
    const media = d.file('media')
    mkdirSync(media, { recursive: true })
    const clip = join(media, '网球.mp4')
    copyFileSync(process.env.DEMO_CLIP ?? '', clip)
    copyFileSync(process.env.DEMO_CLIP ?? '', d.file('workspace/成片.mp4'))

    await d.up({ key: openRouterKey })
    const listed = await keyDirect(d)
    const claude = listed.find(each => each.route.endsWith(CLAUDE))
    const sixThree = listed.filter(each => each.route.endsWith(DIRECT))
    check(
      'Claude 与两条 6.3 都可选，列表不再标「读视频」',
      claude?.selectable === true &&
        sixThree.length === 2 &&
        sixThree.every(each => each.selectable) &&
        listed.every(each => each.video === undefined),
      JSON.stringify([claude?.route, ...sixThree.map(each => each.route)]),
    )

    const desk = await openDesk(d, 'desk')
    const { page } = desk
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await signIn(d, page)
    const film = await startFilm(d, page, d.file('film'))
    try {
      await film.caption('omne：收图片的型号都能看视频，同一个读取工具，原生接口只是另一种写法')
      await sleep(4000)

      await film.caption(
        '① Claude Opus 5.5（经 OpenRouter）看一段 28 秒的网球视频：它自己决定读哪几秒',
      )
      const beforeWatch = sessionIds(d)
      await page.getByRole('button', { name: '新建会话' }).click()
      await pick(page, new RegExp(`^${CLAUDE.replaceAll('.', '\\.')}`, 'u'))
      const watched = await ask(page, film, clip, WATCH)
      check('Claude 看懂了视频', TENNIS.test(watched), watched)
      await openCalls(page, 'Video')
      const claudeReads = logged(d, beforeWatch, 'Video', 'watch')
      check(
        'Claude 经 Video 工具读了视频',
        claudeReads >= 1,
        `会话日志里 ${String(claudeReads)} 次`,
      )
      await film.caption('① Claude 的回答：它看到的帧；声音它听不到，读到的是一行说明')
      await readThrough(page)

      await film.caption('② 同一个会话换到 GPT-6.3 Astra（OpenAI 直连）：同一次读取写成原生项')
      await pick(page, `${DIRECT}（经 openai）`)
      const followed = await ask(page, film, null, FOLLOW)
      check('换型号后接着看懂了视频', /网球|球|秒/u.test(followed), followed)
      await openCalls(page, 'Video')
      const directReads = logged(d, beforeWatch, 'Video', 'watch') - claudeReads
      check(
        '6.3 也经 Video 工具读了视频',
        directReads >= 1,
        `会话日志里这一轮 ${String(directReads)} 次`,
      )
      await readThrough(page)

      await film.caption('③ agent 打开工作区里自己剪的片子，再读它')
      const beforeOwn = sessionIds(d)
      await page.getByRole('button', { name: '新建会话' }).click()
      await pick(page, new RegExp(`^${CLAUDE.replaceAll('.', '\\.')}`, 'u'))
      const own = await ask(page, film, null, OWN)
      await openCalls(page, 'Video')
      const opened = logged(d, beforeOwn, 'Files open', 'own')
      check(
        'agent 用 Files 打开了工作区的视频',
        opened >= 1,
        `会话日志里 Files open ${String(opened)} 次`,
      )
      const ownReads = logged(d, beforeOwn, 'Video', 'own')
      check('agent 读了它打开的视频', ownReads >= 1, `会话日志里 ${String(ownReads)} 次`)
      check('agent 说出了片子里的事', TENNIS.test(own), own)
      await readThrough(page)
      await page.screenshot({ path: d.file('shots/last.png') })
      await film.caption('完')
      await sleep(3000)
    } finally {
      await film.stop()
    }
    const cut = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, 'film-cut.mjs'),
        d.file('film'),
        d.file('demo-media-perception.mp4'),
      ],
      { encoding: 'utf8' },
    )
    d.step(`剪片：退出 ${String(cut.status)} ${`${cut.stdout}${cut.stderr}`.slice(-300)}`)
    await desk.close?.()
    return checks.every(Boolean) && cut.status === 0
      ? { result: '走通' }
      : { result: '有不成立', where: 'see record.md' }
  })
