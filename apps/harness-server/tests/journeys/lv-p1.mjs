// A live session plays the person (persona.mjs): after a typed fact, it calls on the desktop and asks in Chinese
// for the code name and the demo day, says goodbye, and the journey hangs up.
import { journey } from './lib.mjs'
import {
  ended,
  history,
  loopAfter,
  loopOf,
  prepare,
  saidBy,
  terminals,
  type,
} from './live-desk.mjs'
import { callWithPersona } from './persona.mjs'

const PERSONA = [
  '你在打电话给你的助手。只说中文，说话简短。',
  '在被告知「线路已接通」之前一句话也不要说。',
  '接通后问：「刚才说的项目代号是什么、哪天演示？」',
  '听到回答后说一句「谢谢，再见」，然后不再出声，不管对方说什么都不再回答。',
].join('\n')

await journey('lv-p1', '「人」是一通 live 会话：打字之后通话问代号与日子', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-p1', null)
  try {
    await type(
      page,
      '只在这个工作目录里做：记住这件事：项目代号是 Sea Otter，周五演示。只回答「记住了」。',
    )
    await ended(d, 1)
    d.step(`打字的一轮：${terminals(history(d)).at(-1) ?? '没有结束'}`)
    await snap('typed-turn')
    const before = await loopOf(d, id)
    const {
      call,
      persona,
      ended: logged,
    } = await callWithPersona(d, page, snap, {
      instructions: PERSONA,
      via: { mic: 'direct', toPerson: 'direct' },
      kick: '线路已接通。现在开口问你的问题。',
      seconds: 100,
      until: person => /再见|bye/iu.test(person.said()),
    })
    const back = await loopAfter(d, id)
    d.step(`挂断后会话的环：${String(back.loop)}（原来 ${String(before)}）`)
    const mic = await page.getByRole('img', { name: '麦克风开着' }).count()
    const said = saidBy(call.final, 'assistant')
    const heard = persona.heard()
    const fails = [
      /otter|海獭/iu.test(said) && /周五|星期五|friday/iu.test(said)
        ? ''
        : `字幕里它没有答出代号与周五：${said}`,
      /otter|海獭/iu.test(heard) ? '' : `「人」听到的话里没有代号：${heard}`,
      back.loop !== 'live' && back.loop === before ? '' : `挂断后环是 ${String(back.loop)}`,
      mic === 0 ? '' : '挂断后麦克风记号还在',
      logged ? '' : '会话历史里没有这一通的结局',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
