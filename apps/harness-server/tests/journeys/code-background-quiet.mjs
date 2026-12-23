// CODE-A14 with the real model and the processes of a daemon: a program in the background makes a call long after
// the Run that started it ended, while nobody touches the session. The worker must still hold the session.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'

// The key comes from the environment the runner loads, and leaves it before anything is spawned.
const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.GPT_LIVE_API_KEY

const NOTE = 'the heron lands at dusk'
const QUIET_SECONDS = 110
const LAUNCH =
  '只在这个工作目录里做。用 Code 工具写一段程序并放到后台运行（run_in_background 设为 true）：' +
  '程序先用 Shell 执行 sleep 75，再用 Files 读工作目录里的 note.txt，返回它的内容。' +
  '发起之后不要等它的结果，直接回我一句「已放到后台」。'

const entries = history => history.split(/^(?=#\d+ )/mu)
const outcomeReminders = history =>
  entries(history).filter(entry =>
    /^#\d+ message\.system_reminder: This is background call b\d+ /u.test(entry),
  )

await journey(
  'code-background-quiet',
  'Code 放到后台，会话静下来一分多钟之后程序才发下一个调用',
  async d => {
    if (openRouterKey === '') return { result: '走不通', where: '没有 OPENROUTER_API_KEY' }
    await d.up({ key: openRouterKey, waitMs: 300_000 })
    writeFileSync(join(d.dir, 'workspace', 'note.txt'), NOTE)
    d.session('quiet')
    d.say('quiet', LAUNCH)
    const launched = await d.wait('quiet', 1, 6)
    const placeholder = d.history('quiet').includes('This call started in the background')
    d.step(`发起：等到 ${JSON.stringify(launched)}；占位出现 ${String(placeholder)}`)
    // Nothing asks the server in this time: a request through the front would route the session again.
    await sleep(QUIET_SECONDS * 1000)
    d.step(`静了 ${String(QUIET_SECONDS)} 秒，这段时间没有向服务端发任何请求`)
    const told = await d.wait('quiet', 2, 6)
    const history = d.history('quiet')
    const reminders = outcomeReminders(history)
    const withNote = reminders.filter(entry => entry.includes(NOTE)).length
    const unread = reminders.filter(entry => /unavailable|failed/iu.test(entry)).length
    d.step(
      `结局：等到 ${JSON.stringify(told)}；结局提醒 ${String(reminders.length)} 条，带文件内容 ${String(withNote)} 条，说失败或不可用 ${String(unread)} 条`,
    )
    const missed = [
      [placeholder, '发起的那一轮没有后台占位'],
      [reminders.length === 1, '结局提醒应当恰好一条'],
      [withNote === 1, '结局提醒没有带回文件内容'],
      [unread === 0, '结局提醒里有失败或不可用'],
    ]
      .filter(([ok]) => !ok)
      .map(([, why]) => why)
    return missed.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: missed.join('；') }
  },
)
