// CODE-A15 with the real model: the agent runs a program in the foreground, the person cuts in, the program goes
// to the background and goes on, and its outcome comes back by itself.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'

// The key comes from the environment the runner loads, and leaves it before anything is spawned.
const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.GPT_LIVE_API_KEY

const NOTE = 'the heron lands at dusk'
const RUN =
  '只在这个工作目录里做。用 Code 工具写一段程序，在前台运行（不要设 run_in_background）：' +
  '程序先用 Shell 执行 sleep 60，再用 Files 读工作目录里的 note.txt，返回它的内容。' +
  '等程序的结果出来再回答我。'
const CUT_IN = '我插一句，不用管那段程序：一加一等于几？只回答数字。'

const entries = history => history.split(/^(?=#\d+ )/mu)
const called = (history, tool) =>
  [...history.matchAll(/^#\d+ message\.assistant: \[tool call ([A-Za-z]+) /gmu)].filter(
    ([, name]) => name === tool,
  ).length
const outcomeReminders = history =>
  entries(history).filter(entry =>
    /^#\d+ message\.system_reminder: This is background call b\d+ /u.test(entry),
  )

await journey('code-transfer', 'Code 在前台跑着时插话：程序转后台接着跑，结局自己回来', async d => {
  if (openRouterKey === '') return { result: '走不通', where: '没有 OPENROUTER_API_KEY' }
  await d.up({ key: openRouterKey })
  writeFileSync(join(d.dir, 'workspace', 'note.txt'), NOTE)
  const session = d.session('fg')
  d.say('fg', RUN)
  const until = Date.now() + 4 * 60_000
  while (Date.now() < until && called(d.history('fg'), 'Code') === 0) await sleep(3000)
  const started = called(d.history('fg'), 'Code')
  await sleep(10_000)
  const before = d.history('fg')
  const endedBefore = (before.match(/^#\d+ run\.terminal:/gmu) ?? []).length
  d.step(
    `程序在前台：Code 调了 ${String(started)} 次；插话之前这一轮结束了 ${String(endedBefore)} 次`,
  )
  const cut = d.omne(['interrupt-input', '--session', session, '--text', CUT_IN])
  d.step(`插话：命令退出 ${String(cut.status)}`)
  const answered = await d.wait('fg', 1, 6)
  const afterCut = d.history('fg')
  const placed = entries(afterCut).some(
    entry => /^#\d+ message\.tool/u.test(entry) && /background/iu.test(entry),
  )
  const early = outcomeReminders(afterCut).length
  d.step(
    `插话之后：等到 ${JSON.stringify(answered)}；程序的调用有后台占位 ${String(placed)}；这时已有结局提醒 ${String(early)} 条`,
  )
  const told = await d.wait('fg', 2, 8)
  const history = d.history('fg')
  const reminders = outcomeReminders(history)
  const withNote = reminders.filter(entry => entry.includes(NOTE)).length
  d.step(
    `结局：等到 ${JSON.stringify(told)}；结局提醒 ${String(reminders.length)} 条，带文件内容 ${String(withNote)} 条；Code 一共调了 ${String(called(history, 'Code'))} 次`,
  )
  const said = entries(history).filter(
    entry => /^#\d+ message\.assistant: /u.test(entry) && !entry.includes('[tool call'),
  )
  const missed = [
    [started > 0, 'agent 没有调 Code'],
    [endedBefore === 0, '插话之前这一轮已经结束，程序没有在前台等着'],
    [cut.status === 0, '插话的命令没有成功'],
    [placed, '程序的调用没有得到后台占位'],
    [said.some(text => /2|二/u.test(text)), 'agent 没有回答插进来的问题'],
    [withNote === 1, '带文件内容的结局提醒应当恰好一条'],
    [called(history, 'Code') === called(before, 'Code'), '插话之后程序被重新发起了'],
    [(said.at(-1) ?? '').includes('heron'), 'agent 最后没有把文件内容告诉人'],
  ]
    .filter(([ok]) => !ok)
    .map(([, why]) => why)
  return missed.length === 0
    ? { result: '走通', where: '' }
    : { result: '走不通', where: missed.join('；') }
})
