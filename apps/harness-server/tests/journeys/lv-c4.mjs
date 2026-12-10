// J-LV04 on the desktop, real gpt-live-1.1: after a call in which a file was read for the person, the person
// hangs up and types a question about it; the loop the session had answers from what was said on the call.
import { journey } from './lib.mjs'
import { WORD, judgeErrand, walkErrand } from './live-errand.mjs'
import { ended, history, loopOf, terminals, type } from './live-desk.mjs'

const QUESTION = '刚才电话里我让你读的那个词是什么？只回答那个词。'

await journey('lv-c4', 'J-LV04 打完接着打字（真实上游）', async d => {
  const walked = await walkErrand(d, 'lv-c4')
  const { page, snap, id } = walked
  try {
    const errand = judgeErrand(walked)
    d.step(`通话那一段（J-LV02 的判据）：${errand.join('；') || '都成立'}`)
    const loop = await loopOf(d, id)
    const count = terminals(history(d)).length
    await type(page, QUESTION)
    d.step(`人打字：${QUESTION}（打之前会话的环 ${String(loop)}）`)
    await ended(d, count + 1)
    const text = history(d)
    const typed = text.slice(text.lastIndexOf(QUESTION))
    const answer = [...typed.matchAll(/^#\d+ message\.assistant: ([^\n]*)/gmu)].at(-1)?.[1] ?? ''
    d.step(`这一轮：${terminals(text).at(-1) ?? '没有结束'}；它答：${answer}`)
    await snap('typed-after-call')
    const folded = text
      .slice(0, text.lastIndexOf(QUESTION))
      .split(/^#\d+ /mu)
      .filter(
        part =>
          part.startsWith('message.delivered: Live call') &&
          /(caller|model) said|(caller|model):/u.test(part),
      )
    d.step(
      `打字之前已交给模型的通话转写 ${String(folded.length)} 条，含那个词的 ${String(folded.filter(part => /butter|scotch/iu.test(part)).length)} 条`,
    )
    const fails = [
      loop === 'live' ? '打字时环仍是 live' : '',
      WORD.test(answer) ? '' : `它没答出那个词：${answer}`,
      folded.length > 0 ? '' : '历史里没有交给模型的通话转写',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: errand.length > 0 ? `通话那一段：${errand.join('；')}` : '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await walked.desk.close()
  }
})
