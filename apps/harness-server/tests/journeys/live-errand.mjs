// J-LV02 as lv-c2 and lv-c4 walk it: a word the agent cannot guess is in a file of the working directory; on
// the call the person asks for it, the background session reads the file and the call says the word.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brief } from './common.mjs'
import { sleep } from './lib.mjs'
import {
  callAndHangUp,
  history,
  keepHistory,
  loopAfter,
  loopOf,
  prepare,
  saidBy,
} from './live-desk.mjs'
import { callsIn, historyOf, sessionIds } from './scenario.mjs'

export const WORD = /butterscotch|奶油糖|黄油糖|奶油硬糖|butter\s*scotch/iu
const ASK =
  'Please read the file named note dot t x t in the working directory, and tell me the word that is written in it.'

const listed = async (d, narrow = {}) =>
  (
    await d.call(
      'session/v1',
      'list-sessions',
      { cursor: null, limit: 50, ...narrow },
      { revision: 9 },
    )
  ).json?.body?.sessions ?? []
// The list names no definition of a session; narrowing it by one tells which sessions have it.
const definitionOf = async (d, session) =>
  (await listed(d, { definition: 'coding' })).some(each => each.session === session)
    ? 'coding'
    : 'not coding'
const selection = async (d, session) =>
  (await d.call('session/v1', 'read-model-selection', { session }, { revision: 9 })).json?.body

/** Prepares, calls, asks for the word, hangs up once the call said it; answers what a judge reads. */
export async function walkErrand(d, journeyId) {
  const prepared = await prepare(d, journeyId, [
    { silence: 6 },
    { say: 'Only work inside the working directory.' },
    { silence: 1 },
    { say: ASK },
    { silence: 80 },
  ])
  const { page, snap, id } = prepared
  writeFileSync(join(d.dir, 'workspace', 'note.txt'), 'butterscotch\n')
  d.step('工作目录里放了 note.txt，里面一个词：butterscotch')
  const before = sessionIds(d)
  const parentModel = await selection(d, id)
  const loopBefore = await loopOf(d, id)
  let arrivedMs
  let lastRead = 0
  d.step(`会话的模型选择：${brief(parentModel)}；环：${String(loopBefore)}`)
  const call = await callAndHangUp(d, page, snap, {
    label: 'call',
    seconds: 120,
    settleMs: 6000,
    until: lines => WORD.test(saidBy(lines, 'assistant')),
    // When the result of the background session reaches this session, read every two seconds.
    onTick: async at => {
      if (arrivedMs !== undefined || at - lastRead < 2000) return
      lastRead = at
      if (/from dispatch\.message/u.test(history(d))) arrivedMs = at
    },
  })
  d.step(
    `后台会话的来话进了这个会话：按通话后约 ${arrivedMs === undefined ? '没看到' : `${(arrivedMs / 1000).toFixed(1)} s`}（每 2 s 读一次）`,
  )
  const spoken = call.lines.find(line => line.role === 'assistant' && WORD.test(line.text))
  d.step(
    `字幕里那个词出现：按通话后 ${spoken === undefined ? '没出现在单独一段里' : `${(spoken.at / 1000).toFixed(1)} s`}`,
  )
  d.step(`人在字幕里说的：${saidBy(call.final, 'user')}`)
  d.step(`它在字幕里说的：${saidBy(call.final, 'assistant')}`)
  d.record(`\n字幕原文：\n${call.final.map(line => `- ${line.role}：${line.text}`).join('\n')}\n`)
  const back = await loopAfter(d, id)
  d.step(`挂断后会话的环：${String(back.loop)}（挂断后 ${String(back.ms)} ms 读到）`)

  await sleep(3000)
  const sessions = await listed(d)
  const children = [...sessionIds(d)].filter(each => !before.has(each) && each !== id)
  d.step(`通话里新出现的会话：${children.join('、') || '没有'}`)
  const child = children[0]
  let childFacts = {}
  if (child !== undefined) {
    writeFileSync(d.file('child.id'), child)
    const entry = sessions.find(each => each.session === child)
    const parentEntry = sessions.find(each => each.session === id)
    const model = await selection(d, child)
    const definitions = { parent: await definitionOf(d, id), child: await definitionOf(d, child) }
    d.step(`按定义 coding 列出：原会话 ${definitions.parent}，子会话 ${definitions.child}`)
    const childHistory = historyOf(d, 'child')
    writeFileSync(d.file('child.history.txt'), childHistory)
    const calls = callsIn(childHistory)
    d.step(`子会话在列表里：${brief(entry ?? null)}`)
    d.step(`原会话在列表里：${brief(parentEntry ?? null)}`)
    d.step(`子会话的模型选择：${brief(model)}`)
    d.step(`子会话的工具调用：${calls.join('、') || '没有'}`)
    const speaks = [...childHistory.matchAll(/speak\s+(\S+)/gu)].map(match => match[0])
    d.step(`子会话发回里 speak 的写法：${speaks.join('、') || '没有'}`)
    childFacts = { entry, parentEntry, model, calls, childHistory, definitions }
  }
  const main = keepHistory(d)
  const capacity = /capacity/iu.test(
    `${main}${childFacts.childHistory ?? ''}${d.read('serve.out')}${d.read('serve.err')}`,
  )
  d.step(`历史与服务端日志里有没有 capacity：${String(capacity)}`)
  return { ...prepared, call, back, child, childFacts, parentModel, loopBefore, main, capacity }
}

/** The judgments of J-LV02 over what `walkErrand` answered. */
export function judgeErrand(walked) {
  const { call, back, child, childFacts, parentModel, main, capacity } = walked
  const { entry, model, calls = [], definitions } = childFacts
  return [
    back.loop === 'live' ? `挂断后环仍是 live` : '',
    child === undefined ? '没有出现子会话' : '',
    child !== undefined && (definitions.child !== 'coding' || definitions.parent !== 'coding')
      ? `定义不同：${brief(definitions)}`
      : '',
    child !== undefined &&
    (model?.model !== parentModel?.model || model?.reasoningEffort !== parentModel?.reasoningEffort)
      ? `子会话的模型或推理强度不同：${brief(model)} 对 ${brief(parentModel)}`
      : '',
    child !== undefined && !calls.some(each => /^Files read|^Shell/u.test(each))
      ? `子会话没有读文件的工具调用：${calls.join('、')}`
      : '',
    WORD.test(main.slice(main.indexOf('Started a call'))) ? '' : '会话历史里没有那个词',
    WORD.test(saidBy(call.final, 'assistant')) ? '' : '字幕里 agent 没有说出那个词',
    entry !== undefined && entry.archived !== true && entry.state !== 'archived'
      ? ''
      : '挂断后子会话不在列表里或已归档',
    capacity ? '有 capacity 一类的失败' : '',
  ].filter(Boolean)
}
