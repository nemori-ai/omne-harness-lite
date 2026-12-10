// The person (persona.mjs) asks for a long account; 2 s into the agent's voice the journey mixes a spoken
// "stop, one sentence" into the call's microphone, and records whether the agent stopped and what the history kept.
import { readFileSync } from 'node:fs'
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
import { callWithPersona, voices } from './persona.mjs'
import { speechWav } from './voice.mjs'

const STOP = 'Stop. That is enough. Just tell me in one sentence.'
const PERSONA = [
  'You are a person phoning your assistant. Speak English only.',
  'Say nothing until you are told the line is connected.',
  'Then ask: "Please take about a minute and tell me in detail everything we talked about earlier in this session."',
  'Then listen quietly and do not interrupt.',
  'Once they have given you a short one-sentence summary, say "Thanks, bye." and then stay silent.',
].join('\n')
const TYPED =
  '只在这个工作目录里做：记住这三件事：一，项目代号是 Sea Otter；二，周五下午三点在三楼会议室演示；三，演示要带两台测试手机和一份打印的日程。只回答「记住了」。'

await journey('lv-p3', '「人」是一通 live 会话：它讲一段长的，说到一半被打断', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-p3', null)
  try {
    await type(page, TYPED)
    await ended(d, 1)
    d.step(`打字的一轮：${terminals(history(d)).at(-1) ?? '没有结束'}`)
    const before = await loopOf(d, id)
    const clip = d.file('stop.wav')
    const made = speechWav([{ silence: 0.2 }, { say: STOP }, { silence: 0.3 }], clip)
    d.step(`插话「${STOP}」合成 ${made.seconds.toFixed(1)} s`)
    const base64 = readFileSync(clip).toString('base64')
    let line
    let injected
    const { call, ended: logged } = await callWithPersona(d, page, snap, {
      instructions: PERSONA,
      via: { mic: 'webaudio', toPerson: 'direct' },
      kick: 'The line is connected now. Ask your question.',
      seconds: 100,
      settleMs: 4000,
      until: person => injected !== undefined && /\bbye\b/iu.test(person.said()),
      onTick: async (ms, person) => {
        line ??= voices(person)
        await line.read(ms)
        if (injected !== undefined || !/minute|detail/iu.test(person.said())) return
        if (line.voicedFor('omne') < 2000) return
        injected = { ms, ...(await person.inject(base64)) }
        d.step(`插话混进麦克风：按下之后 ${(ms / 1000).toFixed(1)} s，${JSON.stringify(injected)}`)
        await snap('interrupted')
      },
    })
    const back = await loopAfter(d, id)
    d.step(`挂断后会话的环：${String(back.loop)}（原来 ${String(before)}）`)
    d.step(`omne 有声的时段（s，按下起）：${line?.describe('omne') ?? '没量'}`)
    d.step(`送进 omne 麦克风的声音有声的时段：${line?.describe('person') ?? '没量'}`)
    const at = injected?.ms ?? NaN
    const end = at + (injected?.seconds ?? 0) * 1000
    const cut = line?.spans('omne').find(s => s.from < at && (s.to === null || s.to > at))
    const nextSpan = line?.spans('omne').find(s => s.from > (cut?.to ?? at))
    d.step(
      `打断：插话 ${(at / 1000).toFixed(1)}–${(end / 1000).toFixed(1)} s；它当时那段声音止于 ${cut?.to == null ? '没停' : `${(cut.to / 1000).toFixed(1)} s（插话开始后 ${String(cut.to - at)} ms）`}；下一段声音起于 ${nextSpan === undefined ? '没有' : `${(nextSpan.from / 1000).toFixed(1)} s`}`,
    )
    const captions = call.lines.map(l => `+${(l.at / 1000).toFixed(1)} s ${l.role}：${l.text}`)
    d.record(`\n字幕按到达时刻：\n${captions.map(c => `- ${c}`).join('\n')}\n`)
    const reminders =
      history(d).match(
        /^#\d+ message\.system_reminder: Live call[^\n]*: the (caller|model) said:[^\n]*/gmu,
      ) ?? []
    d.record(
      `\n会话历史里的通话话语（按条目号）：\n${reminders.map(r => `- ${r.replace(/Live call \[[^\]]*\]/u, 'Live call')}`).join('\n')}\n`,
    )
    const errors = /run\.terminal:[^\n]*failed/u.test(history(d))
    const fails = [
      injected === undefined ? '没有等到它连续说 2 秒，插话没有混进去' : '',
      cut !== undefined && cut.to !== null ? '' : '插话之后它那段声音没有停',
      back.loop !== 'live' && back.loop === before ? '' : `挂断后环是 ${String(back.loop)}`,
      errors ? '会话历史里有失败的一轮' : '',
      logged ? '' : '会话历史里没有这一通的结局',
    ].filter(Boolean)
    d.step(`它在字幕里说的：${saidBy(call.final, 'assistant')}`)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
