// J-LV03 on the desktop, real gpt-live-1.1: during the call the person types a line in the composer, then asks
// on the call what was typed; the background session has the line, and the call or its result carries it.
import { writeFileSync } from 'node:fs'
import { journey, sleep } from './lib.mjs'
import { callAndHangUp, keepHistory, prepare, saidBy, type } from './live-desk.mjs'
import { historyOf, sessionIds } from './scenario.mjs'

const TYPED = 'The ticket number is QX-4417. Keep it.'
const NUMBER = /4417|44\s*17|forty[- ]four seventeen|four four one seven/iu

await journey('lv-c3', 'J-LV03 通话中打一行字（真实上游）', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-c3', [
    { silence: 20 },
    { say: 'What is the ticket number I just typed? Please read it back to me.' },
    { silence: 40 },
  ])
  try {
    const before = sessionIds(d)
    const call = await callAndHangUp(d, page, snap, {
      label: 'call',
      seconds: 70,
      settleMs: 6000,
      // The answer that counts comes after the person asked: the number said right after the typed line does not.
      until: lines => {
        const asked = lines.findIndex(line => line.role === 'user' && /ticket/iu.test(line.text))
        return asked >= 0 && NUMBER.test(saidBy(lines.slice(asked), 'assistant'))
      },
      onConnected: async () => {
        await sleep(4000)
        await type(page, TYPED)
        d.step(`通话中人在输入框打：${TYPED}`)
        await snap('typed-in-call')
      },
    })
    d.step(`人在字幕里说的：${saidBy(call.final, 'user')}`)
    const said = saidBy(call.final, 'assistant')
    d.step(`它在字幕里说的：${said}`)
    d.record(`\n字幕原文：\n${call.final.map(l => `- ${l.role}：${l.text}`).join('\n')}\n`)
    await sleep(3000)
    const child = [...sessionIds(d)].find(each => !before.has(each) && each !== id)
    let childHistory = ''
    if (child !== undefined) {
      writeFileSync(d.file('child.id'), child)
      childHistory = historyOf(d, 'child')
      writeFileSync(d.file('child.history.txt'), childHistory)
    }
    const main = keepHistory(d)
    const gotIt = childHistory.includes('QX-4417')
    const back = main
      .split(/^#\d+ /mu)
      .filter(part => part.startsWith('message.delivered: A message from') && /4417/u.test(part))
    d.step(`后台会话 ${String(child)} 的历史里有打的那行字：${String(gotIt)}`)
    d.step(
      `后台的来话里有编号：${String(back.length > 0)}；字幕里说出编号：${String(NUMBER.test(said))}`,
    )
    const fails = [
      gotIt ? '' : '后台会话没有收到打的那行字',
      NUMBER.test(said) || back.length > 0 ? '' : '字幕与后台的来话里都没有编号',
    ].filter(Boolean)
    return fails.length === 0
      ? {
          result: '走通',
          where: `字幕${NUMBER.test(said) ? '有' : '没有'}编号，来话${back.length > 0 ? '有' : '没有'}编号`,
        }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
