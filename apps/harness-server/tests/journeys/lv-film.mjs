// The filmed demo (film.mjs): one session goes from text to a call and back twice; the person on the calls is a
// live session (persona.mjs) speaking Chinese, interrupted once by a clip the script mixes in.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFilm } from './film.mjs'
import { TREE, journey, sleep } from './lib.mjs'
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

const FILM = process.env.LV_FILM ?? join(TREE, 'tmp/live-line/film')
const FIRST = [
  '你在给你的助手打电话。只说中文，每次说话简短。',
  '在被告知「线路已接通」之前一句话也不要说。',
  '按顺序做三件事，每件都等对方答完再做下一件：',
  '一，问：「刚才说的项目代号是什么，几点在哪里演示？」',
  '二，听到回答后说：「请读一下工作目录里的 note 点 txt，告诉我里面写的词。」对方说在办的时候安静等着。',
  '三，听到那个词之后说：「好。请把我们今天聊过的全部内容详细讲一遍。」然后安静地听，不要插话。',
  '对方用一句话总结完之后，说「好的，就这样」，然后不再出声。',
].join('\n')
const SECOND = [
  '你在给你的助手打电话。只说中文，说话简短。',
  '在被告知「线路已接通」之前一句话也不要说。',
  '接通后说：「谢谢。我刚才打字问你的是什么？」',
  '听到回答后说「好，再见」，然后不再出声。',
].join('\n')
const STOP = '停，一句话说完就行。'
const pause = ms => sleep(ms)

/** Types `text`, waits for the turn it starts to end, and answers the last reply on the page. */
async function typeAndWait(d, page, text) {
  const count = terminals(history(d)).length
  await type(page, text)
  await ended(d, count + 1)
  const reply = await page.locator('.omne-message[data-role=assistant]').last().innerText()
  return reply.replace(/^Agent\s*/u, '').trim()
}

await journey('lv-film', '录像：一个会话里文字与通话来回切两次', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-film', null)
  let film
  try {
    writeFileSync(join(d.dir, 'workspace', 'note.txt'), 'butterscotch\n')
    d.step('工作目录里放了 note.txt：butterscotch')
    const clip = d.file('stop.wav')
    speechWav([{ silence: 0.2 }, { say: STOP }, { silence: 0.3 }], clip, { voice: 'Tingting' })
    const base64 = readFileSync(clip).toString('base64')
    film = await startFilm(d, page, FILM)
    await film.caption('桌面应用：一个新建的会话，模式是文字')
    await pause(2500)

    await film.caption('1 打字：让它记住三件事')
    await pause(1000)
    film.fast(4)
    await film.caption('1 打字：让它记住三件事（等它用文字答 ×4）')
    const typed = await typeAndWait(
      d,
      page,
      '只在这个工作目录里做：记住三件事：项目代号是海獭，周五下午三点演示，在三楼会议室。',
    )
    film.fast(1)
    d.step(`它用文字答：${typed}`)
    await film.caption('1 它用文字答了')
    await pause(2500)

    await film.caption('2 按「通话」：从文字切到通话（「人」是另一通 gpt-live，说中文）')
    const before = await loopOf(d, id)
    let line
    let injected
    let phase = 2
    const first = await callWithPersona(d, page, snap, {
      label: 'call1',
      instructions: FIRST,
      via: { mic: 'webaudio', toPerson: 'direct' },
      kick: '线路已接通。现在开始做第一件事。',
      seconds: 140,
      hardMs: 145_000,
      settleMs: 3000,
      until: person => injected !== undefined && /就这样|再见/u.test(person.said()),
      onTick: async (ms, person) => {
        line ??= voices(person)
        await line.read(ms)
        const said = person.said()
        if (phase === 2 && /note|txt|读一下/iu.test(said)) {
          phase = 3
          await film.caption('3 通话里交出一件事：读工作目录里的 note.txt')
        }
        if (phase === 3 && /详细/u.test(said)) {
          phase = 4
          await film.caption('4 请它把今天聊过的详细讲一遍')
        }
        if (phase === 4 && injected === undefined && line.voicedFor('omne') >= 2500) {
          injected = { ms, ...(await person.inject(base64)) }
          await film.caption(`4 人在它说到一半时打断：「${STOP}」`)
          d.step(`插话混进麦克风：按下之后 ${(ms / 1000).toFixed(1)} s`)
        }
      },
    })
    await film.caption('5 挂断：切回文字')
    const back = await loopAfter(d, id)
    d.step(`第一次挂断后会话的环：${String(back.loop)}（原来 ${String(before)}）`)
    d.step(`omne 有声的时段：${line?.describe('omne') ?? '没量'}`)
    d.step(`第一通它说的：${saidBy(first.call.final, 'assistant')}`)
    await pause(2500)
    await film.caption('5 打字问：刚才电话里让你读的那个词是什么？')
    await pause(800)
    film.fast(4)
    await film.caption('5 打字问：刚才电话里让你读的那个词是什么？（等它答 ×4）')
    const word = await typeAndWait(d, page, '刚才电话里让你读的那个词是什么？只回答那个词。')
    film.fast(1)
    d.step(`它用文字答：${word}`)
    await film.caption(`5 它用文字答：${word.slice(0, 40)}`)
    await pause(2500)

    await film.caption('6 再按「通话」：第二次切到通话')
    const second = await callWithPersona(d, page, snap, {
      label: 'call2',
      instructions: SECOND,
      via: { mic: 'direct', toPerson: 'direct' },
      kick: '线路已接通。现在开口。',
      seconds: 90,
      hardMs: 100_000,
      settleMs: 3000,
      until: person => /再见/u.test(person.said()),
    })
    d.step(`第二通它说的：${saidBy(second.call.final, 'assistant')}`)
    await film.caption('7 挂断：回到文字')
    const after = await loopAfter(d, id)
    d.step(`第二次挂断后会话的环：${String(after.loop)}`)
    await pause(2500)
    await film.stop()
    film = undefined
    writeFileSync(
      d.file('film.facts.json'),
      JSON.stringify({ injected, typed, word, before, back: back.loop, after: after.loop }),
    )
    return { result: '走通', where: '' }
  } finally {
    await film?.stop().catch(() => undefined)
    await desk.close()
  }
})
