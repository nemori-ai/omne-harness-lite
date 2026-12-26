// Files reads every medium, in the desktop app, filmed: Claude hears a video a person sent through Files alone, the
// same session moves to GPT-6.3 direct whose native read lands on Files open, the agent opens a video of its
// workspace and reads it by reference, and a model that takes text alone reads a recording and is told what a
// picture is. The two keys come from this process's environment and go to setup and to the CLI by standard input.
// usage: L_TREE=<tree> OMNE_FFMPEG=<ffmpeg> OMNE_FFPROBE=<ffprobe> DEMO_CLIP=<mp4> \
//   node --env-file=<.env> demo-media-files-read.mjs <run dir>
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk, signIn } from './desk.mjs'
import { startFilm } from './film.mjs'
import { journey, sleep } from './lib.mjs'
import { sessionIds, tenantOf } from './scenario.mjs'

const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
const openAiKey = process.env.GPT_LIVE_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.GPT_LIVE_API_KEY

const CLAUDE = 'claude-opus-5.6'
const DIRECT = 'gpt-6.3-astra'
const HEAR =
  '这段视频里解说说了什么？请把声音那一段听一下，逐句告诉我，再说说你读了哪几秒、怎么读的。'
const FOLLOW = '换你接着看同一段视频：最后一拍是谁打的、落在哪里、是第几秒？说说你读了哪几秒。'
const OWN =
  '工作区里有一段剪好的片子「成片.mp4」。打开它完整看一遍，告诉我片子里发生了什么，画面有没有不连贯的地方。'
const TEXT_ONLY =
  '工作区里有一段录音「解说.wav」和一张图「一帧.png」。用 Files 打开录音，告诉我说了什么；再用 Files 打开那张图，只凭你从工具结果里拿到的东西说你看到了什么，不要找别的模型代看。'
const PARTS = new Set((process.env.DEMO_PARTS ?? '1234').split(''))
// The commentary of the clip; a model may write it in either language.
const SAID = /serve|rally|underway|发球|回合|开始/iu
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

/** The history of the session made since `before`: as the CLI shows it, and the arguments of each Files call. */
function historyOf(d, before, name) {
  const id = [...sessionIds(d)].find(each => !before.has(each))
  if (id === undefined) throw new Error(`no session was made for ${name}`)
  const read = flags => d.omne(['read-history', '--session', id, '--tenant', tenantOf(d), ...flags])
  const shown = read([])
  if (shown.status !== 0) throw new Error(`read-history of ${name}: ${shown.stderr.slice(0, 300)}`)
  writeFileSync(d.file(`${name}.history.txt`), shown.stdout)
  const raw = read(['--json'])
  writeFileSync(d.file(`${name}.history.json`), raw.stdout)
  return { text: shown.stdout, files: filesCalls(raw.stdout) }
}

/** Every Files call of a history read with --json, as the whole text of its arguments. */
function filesCalls(json) {
  const calls = []
  const walk = value => {
    if (Array.isArray(value)) return value.forEach(walk)
    if (value === null || typeof value !== 'object') return
    if (value.kind === 'tool_call' && value.name === 'Files') calls.push(JSON.stringify(value))
    else Object.values(value).forEach(walk)
  }
  walk(JSON.parse(json || 'null'))
  return calls
}
const opens = calls => calls.filter(call => /"open"/u.test(call))
const byRef = call => /"ref"/u.test(call)
const withInterval = call => /start_seconds/u.test(call)
/** A medium of `kind` in the history the model read as `choice`, its words shown when it has any. */
const readAs = (history, kind, choice) =>
  new RegExp(`\\[${kind} [^\\]]*\\][^\\n]*· model read: ${choice}`, 'u').test(history)

/** Opens each Files call on the page, so what the model asked for shows on film. */
async function openCalls(page) {
  const rows = page.getByRole('button', { name: /^Files/u })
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
  await page.getByRole('combobox', { name: '输入消息' }).fill(text)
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

/** A recording and a picture cut from the clip with the same ffmpeg the release reads with. */
function cutFromClip(clip, workspace) {
  const ffmpeg = process.env.OMNE_FFMPEG ?? ''
  const sound = spawnSync(ffmpeg, [
    '-y',
    '-v',
    'error',
    '-i',
    clip,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    join(workspace, '解说.wav'),
  ])
  const frame = spawnSync(ffmpeg, [
    '-y',
    '-v',
    'error',
    '-ss',
    '3',
    '-i',
    clip,
    '-frames:v',
    '1',
    join(workspace, '一帧.png'),
  ])
  return sound.status === 0 && frame.status === 0
}

if (process.argv[1] === import.meta.filename)
  await journey('demo-media-files-read', 'Files 读一切媒体', async d => {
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
    check('从片子剪出录音与一帧', cutFromClip(clip, d.file('workspace')))

    await d.up({ key: openRouterKey })
    const listed = await keyDirect(d)
    const claude = listed.find(each => each.route.endsWith(CLAUDE))
    const sixThree = listed.find(
      each => each.route.endsWith(DIRECT) && each.route.includes('openai'),
    )
    const textOnly = listed.find(
      each => each.selectable && each.input?.length === 1 && each.input[0] === 'text',
    )
    check(
      'Claude、直连 6.3 与一个只收文字的型号都可选',
      claude?.selectable === true && sixThree?.selectable === true && textOnly !== undefined,
      JSON.stringify([claude?.route, sixThree?.route, textOnly?.route]),
    )

    const desk = await openDesk(d, 'desk')
    const { page } = desk
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await signIn(d, page)
    const film = await startFilm(d, page, d.file('film'))
    try {
      await film.caption(
        'omne：Files 读一切媒体，一个工具，任何型号按自己的能力拿到原件、转写或一行说明',
      )
      await sleep(4000)

      if (PARTS.has('1')) await hearAndFollow(d, page, film, clip, check)
      if (PARTS.has('3')) await ownCut(d, page, film, check)
      if (PARTS.has('4')) await textOnlyModel(d, page, film, textOnly, check)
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
        d.file('demo-media-files-read.mp4'),
      ],
      {
        encoding: 'utf8',
        env: process.env.OMNE_FFMPEG
          ? { ...process.env, FFMPEG: process.env.OMNE_FFMPEG }
          : process.env,
      },
    )
    d.step(`剪片：退出 ${String(cut.status)} ${`${cut.stdout}${cut.stderr}`.slice(-300)}`)
    await desk.close?.()
    return checks.every(Boolean) && cut.status === 0
      ? { result: '走通' }
      : { result: '有不成立', where: 'see record.md' }
  })

/** ① Claude hears a video a person sent, by Files alone; ② the same session goes on with direct 6.3. */
async function hearAndFollow(d, page, film, clip, check) {
  await film.caption('① Claude Opus 5.5（经 OpenRouter）听人发来的视频：只用 Files，读到声音的转写')
  const beforeHear = sessionIds(d)
  await page.getByRole('button', { name: '新建会话' }).click()
  await pick(page, new RegExp(`^${CLAUDE.replaceAll('.', '\\.')}`, 'u'))
  const heard = await ask(page, film, clip, HEAR)
  await openCalls(page)
  const hearing = historyOf(d, beforeHear, 'hear')
  check(
    'Claude 只用 Files 读视频',
    !/\[tool call Video /u.test(hearing.text) && opens(hearing.files).some(withInterval),
    `Files open ${String(opens(hearing.files).length)} 次`,
  )
  check(
    '读出的声音带着转写进了会话，Claude 读的是转写',
    readAs(hearing.text, 'voice', 'transcript'),
  )
  check('Claude 说出了解说的内容', SAID.test(heard), heard)
  await readThrough(page)

  await film.caption('② 同一个会话换到 GPT-6.3 Astra（OpenAI 直连）：它的原生读取落到 Files open')
  await pick(page, `${DIRECT}（经 openai）`)
  const opensBefore = opens(hearing.files).length
  const followed = await ask(page, film, null, FOLLOW)
  await openCalls(page)
  const after = historyOf(d, beforeHear, 'hear')
  check(
    '6.3 的读取记成 Files open',
    opens(after.files).length > opensBefore,
    `这一轮 ${String(opens(after.files).length - opensBefore)} 次`,
  )
  check('换型号后接着看懂了视频', TENNIS.test(followed) || /秒/u.test(followed), followed)
  await readThrough(page)
}

/** ③ The agent opens a cut in its workspace, then reads it by reference. */
async function ownCut(d, page, film, check) {
  await film.caption('③ agent 打开工作区里的片子，再按引用读：不再有单独一步读元数据')
  const beforeOwn = sessionIds(d)
  await page.getByRole('button', { name: '新建会话' }).click()
  await pick(page, new RegExp(`^${CLAUDE.replaceAll('.', '\\.')}`, 'u'))
  const own = await ask(page, film, null, OWN)
  await openCalls(page)
  const owning = historyOf(d, beforeOwn, 'own')
  const ownOpens = opens(owning.files)
  check(
    '先按路径打开，再读一段（按引用还是按路径由型号选）',
    ownOpens.some(args => !byRef(args) && !withInterval(args)) && ownOpens.some(withInterval),
    `Files open ${String(ownOpens.length)} 次`,
  )
  check('没有单独读元数据的一步', !ownOpens.some(args => byRef(args) && !withInterval(args)))
  check('agent 说出了片子里的事', TENNIS.test(own), own)
  await readThrough(page)
}

/** ④ A model that takes words only: the recording comes as its transcript, the picture as a line. */
async function textOnlyModel(d, page, film, textOnly, check) {
  await film.caption(
    `④ 只收文字的型号（${textOnly?.route ?? '?'}）：录音读到转写，图片看到一行说明`,
  )
  const beforeText = sessionIds(d)
  await page.getByRole('button', { name: '新建会话' }).click()
  await pick(
    page,
    new RegExp(`^${(textOnly?.route.split('/').at(-1) ?? '').replaceAll('.', '\\.')}`, 'u'),
  )
  const told = await ask(page, film, null, TEXT_ONLY)
  await openCalls(page)
  const texting = historyOf(d, beforeText, 'text-only')
  check('录音进会话时带着转写，型号读的是转写', readAs(texting.text, 'voice', 'transcript'))
  check('型号说出了录音的内容', SAID.test(told), told)
  check(
    '图片的地方是一行说明，命令照常可用',
    opens(texting.files).length >= 2 && readAs(texting.text, 'image', 'media-note'),
    told,
  )
  await readThrough(page)
}
