// The person (persona.mjs) asks for a word in a file after `sleep 8`, then keeps talking; recorded: whether it
// talked when the background result came, and whether the agent said the result after it, over it, or not at all.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey } from './lib.mjs'
import { history, loopAfter, loopOf, prepare, saidBy } from './live-desk.mjs'
import { callWithPersona, voices } from './persona.mjs'

const WORD = /butterscotch|butter\s*scotch/iu
const PERSONA = [
  'You are a person phoning your assistant. Speak English only.',
  'Say nothing until you are told the line is connected.',
  'Then ask: "Please run sleep 8 in the working directory, then read the file note dot t x t and tell me the word in it."',
  'Right after asking, start telling a long story about your weekend hiking trip and keep talking for about forty seconds; keep going even when they speak.',
  'After the story, listen. Once you have heard the word from the file, say "Thanks, bye." and stay silent.',
].join('\n')

await journey('lv-p4', '「人」是一通 live 会话：后台结果到的时候人正在说话', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-p4', null)
  try {
    writeFileSync(join(d.dir, 'workspace', 'note.txt'), 'butterscotch\n')
    d.step('工作目录里放了 note.txt，里面一个词：butterscotch')
    const before = await loopOf(d, id)
    let line
    let arrived
    let lastRead = 0
    const { call, ended } = await callWithPersona(d, page, snap, {
      instructions: PERSONA,
      via: { mic: 'webaudio', toPerson: 'direct' },
      kick: 'The line is connected now. Ask your question.',
      seconds: 110,
      settleMs: 4000,
      until: person => /\bbye\b/iu.test(person.said()),
      onTick: async (ms, person) => {
        line ??= voices(person)
        const now = await line.read(ms)
        if (arrived !== undefined || ms - lastRead < 1000) return
        lastRead = ms
        if (/from dispatch\.message/u.test(history(d))) {
          arrived = { ms, personTalking: now.person > 0.01, personFor: line.voicedFor('person') }
          d.step(
            `后台的结果进了会话：按下之后约 ${(ms / 1000).toFixed(1)} s；那时人在说话：${String(arrived.personTalking)}`,
          )
        }
      },
    })
    const back = await loopAfter(d, id)
    d.step(`挂断后会话的环：${String(back.loop)}（原来 ${String(before)}）`)
    d.step(`omne 有声的时段（s，按下起）：${line?.describe('omne') ?? '没量'}`)
    d.step(`人（送进 omne 麦克风）有声的时段：${line?.describe('person') ?? '没量'}`)
    const spoken = call.lines.find(l => l.role === 'assistant' && WORD.test(l.text))
    const overlap =
      spoken === undefined
        ? null
        : line
            ?.spans('person')
            .some(s => s.from <= spoken.at && (s.to === null || s.to >= spoken.at - 1500))
    d.step(
      `那个词出现在字幕：${spoken === undefined ? '没有' : `按下之后 ${(spoken.at / 1000).toFixed(1)} s`}；那时人还在说（字幕到达前 1.5 s 内有声）：${String(overlap)}`,
    )
    d.record(
      `\n字幕按到达时刻：\n${call.lines.map(l => `- +${(l.at / 1000).toFixed(1)} s ${l.role}：${l.text}`).join('\n')}\n`,
    )
    const fails = [
      arrived === undefined ? '没看到后台的结果进会话' : '',
      WORD.test(saidBy(call.final, 'assistant')) ? '' : '字幕里它没有说出那个词',
      back.loop !== 'live' ? '' : '挂断后环仍是 live',
      ended ? '' : '会话历史里没有这一通的结局',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: `结果到时人在说话：${String(arrived?.personTalking)}` }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
