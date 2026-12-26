// Generation that takes media, in the desktop app with the real OpenRouter and fal: a talking video from a photo
// and a recording; that video edited, then extended; a video of the workspace dubbed into Chinese; a song with
// lyrics; a passage read in the voice of a recording; a video made after a photo and a recording. A person only
// types and answers cards on the page; each product shows in the conversation and the usage page lists the calls.
// The keys come from this process's environment and go to setup and to the CLI by standard input.
// usage: L_TREE=<tree> L_DESKTOP_APP=<copy> MEDIA_DIR=<inputs> \
//   node --env-file=<keys> media-inputs.mjs <run dir>
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, openDesk, signIn } from './desk.mjs'
import { journey, sleep } from './lib.mjs'
import { answerOnPage, callsIn, cardsOf, historyOf, sessionIds, usageOf } from './scenario.mjs'

const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
const falKey = process.env.FAL_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.FAL_API_KEY

const CHAT = 'gpt-6.3-astra'
const MEDIA = process.env.MEDIA_DIR ?? ''
const PARTS = new Set((process.env.JOURNEY_PARTS ?? '123456').split(''))
const SWITCHES = {
  openrouter: ['heygen/heygen-avatar-6-turbo', 'fish-audio/s3-pro', 'google/lyria-4'],
  fal: [
    'alibaba/happy-wan/edit-video',
    'alibaba/happy-wan/extend-video',
    'bytedance/seed-audio-1.5/video-translation',
    'sand-ai/magi-2/reference-to-video',
  ],
}
const LYRICS = [
  'Morning light on the river',
  'We walk slowly by the shore',
  'Every wave is a small hello',
  'And the sky opens its door',
]

/** Gives fal's key and turns the generation models on, the way an operator does with the CLI. */
function operatorSetup(d) {
  const keyed = spawnSync(
    process.execPath,
    [d.cliBin(), 'setting', 'set', 'model-provider:fal', 'apiKey'],
    {
      env: d.env(),
      cwd: d.dir,
      input: `${falKey}\n`,
      encoding: 'utf8',
    },
  )
  d.step(`fal 的密钥：退出 ${String(keyed.status)}`)
  for (const [provider, models] of Object.entries(SWITCHES)) {
    const on = d.omne([
      'setting',
      'set',
      `model-provider:${provider}`,
      'model-switches',
      '--value',
      JSON.stringify({ generation: Object.fromEntries(models.map(model => [model, true])) }),
    ])
    d.step(
      `打开 ${provider} 的 ${models.length} 个生成型号：退出 ${String(on.status)} ${on.stderr.slice(0, 200)}`,
    )
  }
}

async function pick(page, name) {
  await page.getByRole('combobox', { name: '模型' }).click()
  await sleep(2500)
  await page.getByRole('option', { name }).first().click()
  await sleep(1200)
}

/** Sends `text` with `files` attached in the open session; a new session when `name` is given. */
async function say(d, page, shots, name, text, files = []) {
  const before = sessionIds(d)
  if (name !== null) {
    await page.getByRole('button', { name: '新建会话' }).click()
    await pick(page, new RegExp(`^${CHAT.replaceAll('.', '\\.')}`, 'u'))
  }
  if (files.length > 0) {
    await page.locator('input[type=file][aria-label=选择附件]').setInputFiles(files)
    await sleep(2500)
  }
  await page.getByRole('combobox', { name: '输入消息' }).fill(text)
  await shots.take(files.length > 0 ? '人带上附件，说出要什么' : '人说出要什么')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.getByRole('button', { name: '停止', exact: true })).toBeVisible({
    timeout: 60_000,
  })
  if (name !== null) await remember(d, before, name)
}

async function remember(d, before, name) {
  for (let turn = 0; turn < 60; turn += 1) {
    const made = [...sessionIds(d)].filter(id => !before.has(id))
    if (made.length === 1) {
      writeFileSync(d.file(`${name}.id`), made[0])
      d.record(`- 会话 ${name}：\`${made[0]}\``)
      return
    }
    await sleep(1000)
  }
  throw new Error(`the app made no session for ${name}`)
}

const outcomes = history =>
  [...history.matchAll(/done Models generate|The background call \S+ failed/gu)].map(
    ([text]) => text,
  )

/** Waits until one more generation has an outcome and the agent stopped, answering cards on the page. */
async function untilMade(d, page, shots, name, minutes) {
  const take = { mark: text => d.step(text) }
  const before = outcomes(historyOf(d, name)).length
  const stop = page.getByRole('button', { name: '停止', exact: true })
  const until = Date.now() + minutes * 60_000
  let carded = false
  let outcomeAt = null
  while (Date.now() < until) {
    const history = historyOf(d, name)
    const ended = outcomes(history).slice(before)
    if (ended.length > 0) {
      if (outcomeAt === null) outcomeAt = Date.now()
      if ((await stop.count()) === 0) {
        await sleep(8000)
        if ((await stop.count()) === 0) {
          const final = historyOf(d, name)
          return { history: final, calls: callsIn(final), failed: ended[0].includes('failed') }
        }
      } else if (Date.now() - outcomeAt > 90_000) {
        d.step(`${name}：结局已到，界面仍显示停止；产出已在对话里，照记`)
        const final = historyOf(d, name)
        return {
          history: final,
          calls: callsIn(final),
          failed: ended[0].includes('failed'),
          stalled: true,
        }
      }
    }
    if (cardsOf(d, name).length > 0) {
      if (!carded) await shots.take('型号调用要人点允许，卡上写着型号与参数')
      carded = true
      await answerOnPage(d, page, take)
      await sleep(3000)
      continue
    }
    await sleep(5000)
  }
  return { timeout: true, history: historyOf(d, name), calls: callsIn(historyOf(d, name)) }
}

/** Scrolls to the last media player of the conversation and keeps a picture of it. */
async function showProduct(page, shots, caption, kind) {
  const players =
    kind === 'video' ? page.locator('video') : page.getByRole('button', { name: '播放' })
  const count = await players.count()
  if (count > 0) {
    const last = players.nth(count - 1)
    await last.scrollIntoViewIfNeeded().catch(() => undefined)
    if (kind === 'audio') await last.click().catch(() => undefined)
  }
  await sleep(3000)
  await shots.take(caption)
  return count
}

function shooter(d, page) {
  let at = 0
  const list = []
  return {
    part: '',
    async take(caption) {
      at += 1
      const file = `${this.part}-${String(at).padStart(2, '0')}.png`
      await page.screenshot({ path: d.file(join('shots', file)) })
      list.push({ file, caption: `${this.part}：${caption}` })
      writeFileSync(d.file('shots/captions.json'), JSON.stringify(list, null, 2))
    },
  }
}

await journey('media-inputs', '生成收图、录音与视频：六种新用法', async d => {
  if (openRouterKey === '' || falKey === '')
    throw new Error('this process has no OPENROUTER_API_KEY or FAL_API_KEY')
  const checks = []
  const check = (name, ok, detail) => {
    checks.push(ok)
    d.step(
      `${ok ? '成立' : '不成立'}：${name}${detail ? `（${String(detail).slice(0, 400)}）` : ''}`,
    )
  }
  const workspace = d.file('workspace')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(d.file('shots'), { recursive: true })
  for (const name of ['portrait.jpg', 'speech.mp3', 'speech2.mp3', 'talk.mp4'])
    copyFileSync(join(MEDIA, name), join(workspace, name))
  const photo = join(workspace, 'portrait.jpg')
  const recording = join(workspace, 'speech.mp3')
  const voice = join(workspace, 'speech2.mp3')
  const talk = join(workspace, 'talk.mp4')

  await d.up({ key: openRouterKey })
  operatorSetup(d)
  const since = new Date().toISOString()
  const desk = await openDesk(d, 'desk')
  const { page } = desk
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
  await signIn(d, page)
  const shots = shooter(d, page)
  const made = (name, result, models, kind, players) => {
    const used = result.calls.some(call => call === 'Models generate')
    check(`${name}：agent 调了 Models generate`, used, result.calls.join(', '))
    const model = models.find(each => result.history.includes(each))
    check(`${name}：经合用的型号生成`, model !== undefined, model ?? models.join(' / '))
    check(`${name}：生成成功，没有超时`, result.timeout !== true && result.failed !== true)
    check(
      `${name}：对话里有${kind === 'video' ? '视频播放器' : '语音'}`,
      players > 0,
      String(players),
    )
  }

  if (PARTS.has('1')) {
    shots.part = 'J1'
    await say(d, page, shots, 'j1', '让照片里这个人把这段录音说出来，做成一段口播视频。', [
      photo,
      recording,
    ])
    const result = await untilMade(d, page, shots, 'j1', 15)
    const players = await showProduct(
      page,
      shots,
      '口播视频出现在对话里，照片里的人在说录音里的话',
      'video',
    )
    made('J1 口播', result, ['heygen/heygen-avatar-6-turbo'], 'video', players)
  }
  if (PARTS.has('2')) {
    shots.part = 'J2'
    await say(d, page, shots, null, '把这段视频的背景换成一面木书架，人和她说的话都别动。')
    const edited = await untilMade(d, page, shots, 'j1', 20)
    const shown = await showProduct(page, shots, '改好的视频：背景换成书架', 'video')
    made('J2 改视频', edited, ['alibaba/happy-wan/edit-video'], 'video', shown)
    await say(d, page, shots, null, '再往后续 3 秒：她说完之后对着镜头微笑。')
    const extended = await untilMade(d, page, shots, 'j1', 20)
    const more = await showProduct(page, shots, '续出的一段', 'video')
    made('J2 续视频', extended, ['alibaba/happy-wan/extend-video'], 'video', more)
  }
  if (PARTS.has('3')) {
    shots.part = 'J3'
    await say(
      d,
      page,
      shots,
      'j3',
      '工作区里有一段 talk.mp4，用视频翻译的生成型号把它翻成中文配音的版本。',
    )
    const result = await untilMade(d, page, shots, 'j3', 20)
    const players = await showProduct(page, shots, '翻成中文配音的视频', 'video')
    made('J3 翻译', result, ['bytedance/seed-audio-1.5/video-translation'], 'video', players)
  }
  if (PARTS.has('4')) {
    shots.part = 'J4'
    await say(
      d,
      page,
      shots,
      'j4',
      `写一首 45 秒左右、轻快的木吉他民谣，女声来唱，歌词用我给的：\n${LYRICS.join('\n')}`,
    )
    const result = await untilMade(d, page, shots, 'j4', 15)
    const players = await showProduct(page, shots, '一首歌出现在对话里，点开就播', 'audio')
    made('J4 写歌', result, ['google/lyria-4'], 'audio', players)
  }
  if (PARTS.has('5')) {
    shots.part = 'J5'
    await say(
      d,
      page,
      shots,
      'j5',
      '用这段录音里的声音读这句话：今天的会议改到下午三点，请大家准时参加。',
      [voice],
    )
    const result = await untilMade(d, page, shots, 'j5', 10)
    const players = await showProduct(page, shots, '照这个音色读出的一段语音', 'audio')
    made(
      'J5 参考音色',
      result,
      ['fish-audio/s3-pro', 'bytedance-seed/seed-audio-1-5'],
      'audio',
      players,
    )
  }
  if (PARTS.has('6')) {
    shots.part = 'J6'
    await say(
      d,
      page,
      shots,
      'j6',
      '照这段视频里的人和这段录音里的声音，生成一段 5 秒的视频：她坐在咖啡馆里对着镜头说话。',
      [talk, recording],
    )
    const result = await untilMade(d, page, shots, 'j6', 20)
    const players = await showProduct(page, shots, '照着视频与录音生成的视频', 'video')
    made('J6 照着生成', result, ['sand-ai/magi-2/reference-to-video'], 'video', players)
  }

  shots.part = 'U'
  await page
    .locator('.shell-nav-link, [data-nav-page]')
    .filter({ hasText: /^用量/u })
    .first()
    .click()
    .catch(() => undefined)
  await sleep(4000)
  await shots.take('用量页列出这几次生成调用与花费')
  for (const name of ['j1', 'j3', 'j4', 'j5', 'j6'])
    if (PARTS.has(name.slice(1)) || (name === 'j1' && PARTS.has('2'))) usageOf(d, name, since)
  await desk.close?.()
  return checks.every(Boolean) ? { result: '走通' } : { result: '有不成立', where: 'see record.md' }
})
