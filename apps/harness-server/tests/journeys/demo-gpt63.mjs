// GPT-6.3 Astra in the desktop app, filmed: a voice memo heard natively through OpenRouter and through OpenAI
// itself, then a video read natively through OpenAI, the model asking the Video tool for the seconds it wants.
// The two keys come from this process's environment and go to setup and to the CLI by standard input only.
// usage: L_TREE=<tree> OMNE_FFMPEG=<ffmpeg> OMNE_FFPROBE=<ffprobe> DEMO_MEMO=<mp3> DEMO_CLIP=<mp4> \
//   node --env-file=<.env> demo-gpt63.mjs <run dir>
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk, signIn } from './desk.mjs'
import { startFilm } from './film.mjs'
import { journey, sleep } from './lib.mjs'

const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
const openAiKey = process.env.GPT_LIVE_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.GPT_LIVE_API_KEY

const MODEL = 'gpt-6.3-astra'
const MEMO_ASK = '听一下这段语音备忘，帮我整理成一份待办清单：每条写清时间、地点和要带的东西。'
const CLIP_ASK =
  '看一下这段视频：发生了什么？这一分是怎么得的，谁赢了？说说你看了哪几秒、听到了什么。'

/** Turns the direct model on and gives OpenAI's key, the way an operator does with the CLI. */
async function keyDirect(d) {
  for (let turn = 0; turn < 20; turn += 1) {
    const on = d.omne([
      'setting',
      'set',
      'model-provider:openai',
      'model-switches',
      '--value',
      JSON.stringify({ llm: { [MODEL]: true } }),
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
  const listed =
    (await d.call('model/v1', 'list-models', {}, { revision: 6 })).json?.body?.models ?? []
  const both = listed.filter(each => each.route.endsWith(MODEL))
  d.step(
    `列出的 6.3：${both.map(each => `${each.route}（${each.selectable ? '可选' : '不可选'}，凭据 ${each.credential}${each.video ? '，读视频' : ''}）`).join('；')}`,
  )
  return both
}

/** Picks the model of the open session in its heading: the two routes of one name say who serves each. */
async function pick(page, provider) {
  await page.getByRole('combobox', { name: '模型' }).click()
  await sleep(3500)
  await page.getByRole('option', { name: `${MODEL}（经 ${provider}）`, exact: true }).click()
  await expect(page.getByRole('combobox', { name: '模型' })).toContainText(MODEL)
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

/** Opens each call of the Video tool in the last turn, so what the model chose to read shows. */
async function openReads(page) {
  const rows = page.getByRole('button', { name: /^Video/u })
  const count = await rows.count()
  for (let at = 0; at < count; at += 1) {
    const row = rows.nth(at)
    await row.scrollIntoViewIfNeeded().catch(() => undefined)
    await row.click().catch(() => undefined)
    await sleep(2500)
  }
  await sleep(3000)
}

/** Attaches `file`, asks `text`, and waits for the turn to end; answers the last reply. */
async function ask(page, film, file, text) {
  await page.locator('input[type=file][aria-label=选择附件]').setInputFiles(file)
  await sleep(1500)
  await page.getByRole('textbox', { name: '输入消息' }).fill(text)
  await sleep(800)
  await page.getByRole('button', { name: '发送' }).click()
  const stop = page.getByRole('button', { name: '停止', exact: true })
  await expect(stop).toBeVisible({ timeout: 60_000 })
  film.fast(6)
  await expect(stop).toHaveCount(0, { timeout: 600_000 })
  film.fast(1)
  await sleep(2500)
  return (await page.locator('.omne-message[data-role=assistant]').last().innerText()).trim()
}

if (process.argv[1] === import.meta.filename)
  await journey('demo-gpt63', 'GPT-6.3 Astra：两条路由听录音，直连看视频', async d => {
    if (openRouterKey === '' || openAiKey === '')
      throw new Error('this process has no OPENROUTER_API_KEY or GPT_LIVE_API_KEY')
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(`${ok ? '成立' : '不成立'}：${name}${detail ? `（${detail.slice(0, 300)}）` : ''}`)
    }
    const media = d.file('media')
    mkdirSync(media, { recursive: true })
    const memo = join(media, '语音备忘.mp3')
    const clip = join(media, '网球.mp4')
    copyFileSync(process.env.DEMO_MEMO ?? '', memo)
    copyFileSync(process.env.DEMO_CLIP ?? '', clip)

    await d.up({ key: openRouterKey })
    const both = await keyDirect(d)
    check(
      '两条路由的 GPT-6.3 Astra 都可选，只有直连的读视频',
      both.length === 2 &&
        both.every(each => each.selectable && each.credential === 'available') &&
        both.filter(each => each.video === true).length === 1,
      JSON.stringify(both.map(each => [each.route, each.selectable, each.credential, each.video])),
    )

    const desk = await openDesk(d, 'desk')
    const { page } = desk
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await signIn(d, page)
    const film = await startFilm(d, page, d.file('film'))
    try {
      await film.caption('omne × GPT-6.3 Astra：经 OpenRouter 与 OpenAI 直连，原生听录音、看视频')
      await sleep(4000)
      await film.caption('① 经 OpenRouter：模型直接听一段 19 秒的语音备忘（不先转文字）')
      await page.getByRole('button', { name: '新建会话' }).click()
      await pick(page, 'openrouter')
      const viaGateway = await ask(page, film, memo, MEMO_ASK)
      check(
        'OpenRouter 路由听懂了录音',
        /王总|国贸|合同/u.test(viaGateway) && /李|财务|报告/u.test(viaGateway),
        viaGateway,
      )
      await readThrough(page)

      await film.caption('② OpenAI 直连：同一段语音备忘，同一个型号的另一条路由')
      await page.getByRole('button', { name: '新建会话' }).click()
      await pick(page, 'openai')
      const direct = await ask(page, film, memo, MEMO_ASK)
      check('直连路由听懂了录音', /王总|国贸|合同/u.test(direct) && /游泳/u.test(direct), direct)
      await readThrough(page)

      await film.caption('③ OpenAI 直连：原生看视频，模型自己决定读哪几秒、要不要听声音')
      const watched = await ask(page, film, clip, CLIP_ASK)
      check('直连路由看懂了视频', /网球|球/u.test(watched), watched)
      const flow = await page.locator('main').innerText()
      check('模型经 Video 工具读了视频', /Video|看视频/u.test(flow), flow.slice(-1200))
      await film.caption('模型调用 Video 工具：先读元数据，再按它自己选的时段与帧率读帧和声音')
      await openReads(page)
      await film.caption('③ 模型的回答：逐秒说回合，并说出听到的解说')
      await readThrough(page)
      await page.screenshot({ path: d.file('shots/last.png') })
      await film.caption('完')
      await sleep(3000)
    } finally {
      await film.stop()
    }
    const cut = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'film-cut.mjs'), d.file('film'), d.file('demo-gpt63.mp4')],
      { encoding: 'utf8' },
    )
    d.step(`剪片：退出 ${String(cut.status)} ${`${cut.stdout}${cut.stderr}`.slice(-300)}`)
    await desk.close?.()
    return checks.every(Boolean) && cut.status === 0
      ? { result: '走通' }
      : { result: '有不成立', where: 'see record.md' }
  })
