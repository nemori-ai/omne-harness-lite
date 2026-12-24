// CODE-A14 with the real model: the agent puts a program in the background, the person goes on talking, and the
// outcome of the program comes back by itself.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey } from './lib.mjs'

// The key comes from the environment the runner loads, and leaves it before anything is spawned.
const openRouterKey = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
delete process.env.GPT_LIVE_API_KEY

const NOTE = 'the heron lands at dusk'
const LAUNCH =
  '只在这个工作目录里做。用 Code 工具写一段程序并放到后台运行（run_in_background 设为 true）：' +
  '程序先用 Shell 执行 sleep 45，再用 Files 读工作目录里的 note.txt，返回它的内容。' +
  '发起之后不要等它的结果，直接回我一句「已放到后台」。'
const MEANWHILE = '程序还在跑的时候我问一句：用 BkgToolCalls 列出后台的调用，告诉我它的短号和状态。'

/** The entries of a history as the CLI prints it, one text each. */
const entries = history => history.split(/^(?=#\d+ )/mu)
const called = history =>
  [...history.matchAll(/^#\d+ message\.assistant: \[tool call ([A-Za-z]+) /gmu)].map(
    ([, tool]) => tool,
  )
/** The outcome reminders of background calls, by the short number each names. */
function outcomes(history) {
  const told = new Map()
  for (const entry of entries(history)) {
    const short = /^#\d+ message\.system_reminder: This is background call (b\d+) /u.exec(
      entry,
    )?.[1]
    if (short !== undefined) told.set(short, [...(told.get(short) ?? []), entry])
  }
  return told
}

await journey('code-background', 'Code 放到后台：接着对话，收到结局', async d => {
  if (openRouterKey === '') return { result: '走不通', where: '没有 OPENROUTER_API_KEY' }
  await d.up({ key: openRouterKey })
  writeFileSync(join(d.dir, 'workspace', 'note.txt'), NOTE)
  d.session('bg')
  d.say('bg', LAUNCH)
  const launched = await d.wait('bg', 1, 6)
  const afterLaunch = d.history('bg')
  const placeholder = afterLaunch.includes('This call started in the background')
  const launches = called(afterLaunch).filter(tool => tool === 'Code').length
  d.step(
    `发起：等到 ${JSON.stringify(launched)}；占位出现 ${String(placeholder)}；Code 调了 ${String(launches)} 次`,
  )
  d.say('bg', MEANWHILE)
  const listed = await d.wait('bg', 2, 6)
  const listedCalls = called(d.history('bg')).filter(tool => tool === 'BkgToolCalls').length
  d.step(`插话：等到 ${JSON.stringify(listed)}；BkgToolCalls 调了 ${String(listedCalls)} 次`)
  const told = await d.wait('bg', 3, 6)
  const history = d.history('bg')
  const each = [...outcomes(history)].map(([short, texts]) => [
    short,
    texts.length,
    texts.some(text => text.includes(NOTE)),
  ])
  d.step(
    `结局：等到 ${JSON.stringify(told)}；各后台调用的结局提醒（短号、条数、带不带文件内容）${JSON.stringify(each)}`,
  )
  const said = entries(history).filter(
    entry => /^#\d+ message\.assistant: /u.test(entry) && !entry.includes('[tool call'),
  )
  const missed = [
    [placeholder, '发起的那一轮没有后台占位'],
    [listedCalls > 0, '插话那一轮没有列后台调用'],
    [
      each.length > 0 && each.every(([, count]) => count === 1),
      '每个后台调用的结局提醒应当恰好一条',
    ],
    [each.some(([, , withNote]) => withNote), '没有一条结局提醒带回文件内容'],
    [told.ended >= 3, '结局没有唤起新的一轮'],
    [(said.at(-1) ?? '').includes('heron'), 'agent 最后没有把文件内容告诉人'],
  ]
    .filter(([ok]) => !ok)
    .map(([, why]) => why)
  return missed.length === 0
    ? { result: '走通', where: '' }
    : { result: '走不通', where: missed.join('；') }
})
