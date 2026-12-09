// J-LV01 on the desktop, real gpt-live-1.1: the person chats in text, presses 通话, asks to go on with it, and
// the answer in the transcript carries what was typed; after hanging up the session is back on its loop.
import { expect } from './desk.mjs'
import { journey } from './lib.mjs'
import {
  callAndHangUp,
  ended,
  history,
  keepHistory,
  loopAfter,
  loopOf,
  prepare,
  saidBy,
  terminals,
  type,
} from './live-desk.mjs'

const ASK =
  'Hi. Let us continue with what we were just discussing. What is the project code name, and when is the demo?'

await journey('lv-c1', 'J-LV01 文字聊着，改成通话（真实上游）', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-c1', [
    { silence: 6 },
    { say: ASK },
    { silence: 20 },
  ])
  try {
    await type(
      page,
      '只在这个工作目录里做：记住这件事：项目代号是 Sea Otter，周五演示。只回答「记住了」。',
    )
    await ended(d, 1)
    d.step(`打字的一轮：${terminals(history(d)).at(-1) ?? '没有结束'}`)
    await snap('typed-turn')
    const before = await loopOf(d, id)
    d.step(`通话之前会话的环：${String(before)}`)

    let during
    const call = await callAndHangUp(d, page, snap, {
      label: 'call',
      seconds: 60,
      onConnected: async () => {
        during = await loopOf(d, id)
        d.step(`通话中会话的环：${String(during)}`)
      },
      until: lines => /otter|friday|周五/iu.test(saidBy(lines, 'assistant')),
    })
    const back = await loopAfter(d, id)
    const after = back.loop
    d.step(`挂断后会话的环：${String(after)}（挂断后 ${String(back.ms)} ms 读到）`)
    const kept = keepHistory(d)
    d.step(`会话历史留在 main.history.txt：${String(kept.split('\n').length)} 行`)
    const block = await page.getByRole('region', { name: '通话转写' }).count()
    const mic = await page.getByRole('img', { name: '麦克风开着' }).count()
    d.step(`对话里的通话块 ${String(block)} 个；麦克风记号 ${String(mic)} 个`)
    const said = saidBy(call.final, 'assistant')
    d.step(`人在字幕里说的：${saidBy(call.final, 'user')}`)
    d.step(`它在字幕里说的：${said}`)
    d.record(`\n字幕原文：\n${call.final.map(line => `- ${line.role}：${line.text}`).join('\n')}\n`)
    await expect(page.getByRole('region', { name: '通话转写' }).first()).toBeVisible()
    const fails = [
      during === 'live' ? '' : `通话中环是 ${String(during)}`,
      after !== 'live' && after === before
        ? ''
        : `挂断后环是 ${String(after)}，原来是 ${String(before)}`,
      /otter|friday|周五/iu.test(said) ? '' : '字幕里它的话没有代号也没有周五',
      block > 0 ? '' : '对话里没有通话块',
      mic === 0 ? '' : '挂断后麦克风记号还在',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
