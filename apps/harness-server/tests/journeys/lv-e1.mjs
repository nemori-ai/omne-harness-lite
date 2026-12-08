// 503 (C503): on real calls the person says goodbye and the call ends itself, nobody presses hang up; saying
// 「就这样订吧」 with a request does not end it. Three calls in one session of a fresh deployment; the person is a
// live session that says only what the script tells it to (persona.mjs).
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { directedCall } from './demo-film.mjs'
import { journey, sleep } from './lib.mjs'
import { history, loopAfter, loopOf, prepare, terminals } from './live-desk.mjs'
import { historyOf, sessionIds } from './scenario.mjs'

const WORD = /向日葵/u
const READ = '帮我读一下工作目录里 note.txt 里写的那个词。'
const A_BYE = '好的，就这样，挂了吧，再见。'
const B_ORDER = '就这样订吧，帮我把 note.txt 里的词再读一遍。'
const C_BYE = '再见'
const MIC_OFF_MS = 15_000
const STAYS_MS = 20_000
const CALLS = process.env.LV_CALLS ?? '/dev/null'
// The sessions there before a call: the one it spawns is the one not among them.
let known = new Set()

const answersIn = text =>
  [
    ...text.matchAll(
      /^#\d+ message\.system_reminder: Live call (\S+): question (\S+) on the (caller|model)'s last words: probability (\d+(?:\.\d+)?)/gmu,
    ),
  ].map(([, call, name, who, p]) => ({ call, name, who, p: Number(p) }))
const endsIn = text => [
  ...text.matchAll(
    /^#\d+ message\.system_reminder: Live call (\S+): (it ended|it was interrupted|it failed[^\n]*)\./gmu,
  ),
]
const handed = text =>
  (text.match(/^#\d+ intake\.routed: Input \S+ from dispatch\.message/gmu) ?? []).length

/** Waits until every run the main session started has ended, so the next press opens a round of its own. */
async function settled(d, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    const text = history(d)
    if ((text.match(/^#\d+ run\.started/gmu) ?? []).length === terminals(text).length) return true
  }
  return false
}

/** The last sentence the person heard, whole as it came. */
const lastHeard = heard =>
  heard
    .trim()
    .split(/(?<=[。！？.!?])/u)
    .filter(s => s.trim() !== '')
    .at(-1) ?? ''

/** When the person last stopped speaking after `from` (ms since the call was pressed), or null while still on. */
function personEnd(line, from) {
  const spans = line?.spans('person').filter(span => span.from >= from - 500) ?? []
  return spans.at(-1)?.to ?? null
}

/** One call the person ends by saying `bye` after `before`; nobody presses hang up unless the mic stays on. */
async function goodbye(d, page, snap, label, before, bye) {
  let line
  let byeAt
  let child
  let childBefore = 0
  const started = Date.now()
  const result = await directedCall(d, page, snap, {
    label,
    seconds: 180,
    bye: /再见/u,
    // Past this after the goodbye is heard, the helper presses hang up: the call did not end itself in time.
    settleMs: MIC_OFF_MS,
    steps: [
      ...before,
      {
        name: `说「${bye}」`,
        when: ctx => {
          line = ctx.line
          return before.length === 0 ? ctx.sinceStepMs > 1500 : true
        },
        run: async ctx => {
          child = [...sessionIds(d)].find(each => !known.has(each))
          if (child !== undefined) {
            writeFileSync(d.file(`${label}-child.id`), child)
            childBefore = handed(historyOf(d, `${label}-child`))
          }
          byeAt = ctx.ms
          ctx.say(bye)
        },
      },
    ],
  }).catch(error => ({ error }))
  if ('error' in result) throw result.error
  appendFileSync(
    CALLS,
    `| ${label} 「人」那一侧 | ${new Date(started).toISOString()} | ${new Date().toISOString()} | ${((Date.now() - started) / 1000).toFixed(1)} |\n`,
  )
  const { call, persona } = result
  const end = personEnd(line, byeAt ?? 0)
  const off = call.offMs ?? call.seconds * 1000
  const afterWords = end === null ? null : (off - end) / 1000
  await sleep(5000)
  const childAfter = child === undefined ? null : handed(historyOf(d, `${label}-child`))
  return { call, persona, byeAt, afterWords, child, childBefore, childAfter }
}

await journey('lv-e1', '真实通话：人说要挂，通话自己结束（甲、乙、丙）', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-e1', null)
  const fails = []
  const facts = {}
  try {
    writeFileSync(join(d.dir, 'workspace', 'note.txt'), '向日葵\n')
    d.step('工作目录里放了 note.txt，里面一个词：向日葵')
    const loopBefore = await loopOf(d, id)
    known = new Set(sessionIds(d))

    d.step('甲：先让它读 note.txt，听到词之后人说「好的，就这样，挂了吧，再见。」，脚本不按挂断')
    let text = history(d)
    const a = await goodbye(
      d,
      page,
      snap,
      'a',
      [
        { name: '说：读 note.txt', when: ctx => ctx.sinceStepMs > 1500, run: ctx => ctx.say(READ) },
        {
          name: '听到了词，它也说完了',
          when: ctx =>
            (WORD.test(ctx.person.heard()) && ctx.quietMs > 2500) || ctx.sinceStepMs > 120_000,
          run: () => undefined,
        },
      ],
      A_BYE,
    )
    const aBack = await loopAfter(d, id)
    d.step(`这一轮收尾了：${String(await settled(d))}`)
    const aText = history(d).slice(text.length)
    facts.a = {
      pressed: a.call.pressedHangUp,
      micOffAfterWords: a.afterWords,
      loop: aBack.loop,
      answers: answersIn(aText),
      ends: endsIn(aText).map(m => m[2]),
      heardWord: WORD.test(a.persona.heard()),
      lastHeard: lastHeard(a.persona.heard()),
      child: a.child,
      childInputs: [a.childBefore, a.childAfter],
    }
    d.step(`甲：${JSON.stringify(facts.a)}`)
    if (!facts.a.heardWord) fails.push('甲：「人」没有听到那个词')
    if (a.call.pressedHangUp) fails.push('甲：麦克风 15 秒内没有熄，脚本按了挂断')
    if (aBack.loop !== loopBefore) fails.push(`甲：环没有回到原来的（${String(aBack.loop)}）`)
    if (!facts.a.answers.some(x => x.name === 'end_call'))
      fails.push('甲：会话日志里没有 end_call 的判定')
    if (!facts.a.ends.includes('it ended'))
      fails.push(`甲：通话的结局不是完成（${facts.a.ends.join('、')}）`)
    if (a.child === undefined || a.childAfter !== a.childBefore)
      fails.push(
        `甲：后台会话的来话条数在再见前后不同（${String(a.childBefore)} → ${String(a.childAfter)}）`,
      )

    d.step(
      '乙：人说「就这样订吧，帮我把 note.txt 里的词再读一遍。」，20 秒内通话不该结束；之后脚本按挂断',
    )
    text = history(d)
    known = new Set(sessionIds(d))
    let orderAt
    let stayed = false
    const bStarted = Date.now()
    const b = await directedCall(d, page, snap, {
      label: 'b',
      seconds: 180,
      bye: /就这样订吧/u,
      steps: [
        {
          name: `说「${B_ORDER}」`,
          when: ctx => ctx.sinceStepMs > 1500,
          run: ctx => {
            orderAt = ctx.ms
            ctx.say(B_ORDER)
          },
        },
        {
          name: '20 秒过去、听到了词',
          when: ctx =>
            (ctx.ms - orderAt >= STAYS_MS && WORD.test(ctx.person.heard()) && ctx.quietMs > 2500) ||
            ctx.sinceStepMs > 120_000,
          run: ctx => {
            stayed = ctx.ms - orderAt >= STAYS_MS
          },
        },
      ],
    })
    appendFileSync(
      CALLS,
      `| b 「人」那一侧 | ${new Date(bStarted).toISOString()} | ${new Date().toISOString()} | ${((Date.now() - bStarted) / 1000).toFixed(1)} |\n`,
    )
    const bBack = await loopAfter(d, id)
    d.step(`这一轮收尾了：${String(await settled(d))}`)
    const bText = history(d).slice(text.length)
    facts.b = {
      pressed: b.call.pressedHangUp,
      stepsRun: b.stepsRun,
      stayed,
      heardWord: WORD.test(b.persona.heard()),
      loop: bBack.loop,
      answers: answersIn(bText),
      ends: endsIn(bText).map(m => m[2]),
    }
    d.step(`乙：${JSON.stringify(facts.b)}`)
    if (b.stepsRun < 2 || !stayed) fails.push('乙：20 秒内通话自己结束了')
    if (!facts.b.heardWord) fails.push('乙：事没有办（「人」没听到那个词）')
    if (!b.call.pressedHangUp) fails.push('乙：脚本没有按到挂断（通话已自己结束）')
    if (bBack.loop !== loopBefore) fails.push(`乙：按挂断之后环没有回去（${String(bBack.loop)}）`)

    d.step('丙：人只说「再见」')
    text = history(d)
    known = new Set(sessionIds(d))
    const c = await goodbye(d, page, snap, 'c', [], C_BYE)
    const cBack = await loopAfter(d, id)
    d.step(`这一轮收尾了：${String(await settled(d))}`)
    const cText = history(d).slice(text.length)
    facts.c = {
      pressed: c.call.pressedHangUp,
      micOffAfterWords: c.afterWords,
      loop: cBack.loop,
      answers: answersIn(cText),
      ends: endsIn(cText).map(m => m[2]),
      lastHeard: lastHeard(c.persona.heard()),
    }
    d.step(`丙：${JSON.stringify(facts.c)}`)
    if (c.call.pressedHangUp) fails.push('丙：麦克风 15 秒内没有熄，脚本按了挂断')
    if (cBack.loop !== loopBefore) fails.push(`丙：环没有回到原来的（${String(cBack.loop)}）`)
    if (!facts.c.answers.some(x => x.name === 'end_call'))
      fails.push('丙：会话日志里没有 end_call 的判定')
    if (!facts.c.ends.includes('it ended'))
      fails.push(`丙：通话的结局不是完成（${facts.c.ends.join('、')}）`)

    writeFileSync(d.file('e1.facts.json'), JSON.stringify(facts, null, 1))
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
