// A live session plays the person (persona.mjs): in English it asks for the word in a file of the working
// directory, waits while a background session reads it, repeats the word, asks how many letters, says goodbye.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { journey, sleep } from './lib.mjs'
import { loopAfter, loopOf, prepare, saidBy } from './live-desk.mjs'
import { callWithPersona } from './persona.mjs'
import { callsIn, historyOf, sessionIds } from './scenario.mjs'

const WORD = /butterscotch|butter\s*scotch/iu
const PERSONA = [
  'You are a person phoning your assistant. Speak English only, in short sentences.',
  'Say nothing until you are told the line is connected.',
  'Then ask: "Please read the file note dot t x t in the working directory and tell me the word in it."',
  'While they work on it, wait; you may ask once "How much longer?".',
  'When you hear the word, repeat it back once and ask "How many letters does it have?"',
  'After they answer the number, say "Thanks, bye." and then stay silent whatever they say.',
].join('\n')

const LETTERS = /\b12\b|twelve/iu

await journey('lv-p2', '「人」是一通 live 会话：通话里请它读文件里的词、追问字母数', async d => {
  const { page, snap, id, desk } = await prepare(d, 'lv-p2', null)
  try {
    writeFileSync(join(d.dir, 'workspace', 'note.txt'), 'butterscotch\n')
    d.step('工作目录里放了 note.txt，里面一个词：butterscotch')
    const before = sessionIds(d)
    const loopBefore = await loopOf(d, id)
    const { call, persona, ended } = await callWithPersona(d, page, snap, {
      instructions: PERSONA,
      via: { mic: 'direct', toPerson: 'direct' },
      kick: 'The line is connected now. Ask your question.',
      seconds: 110,
      settleMs: 4000,
      until: person => /\bbye\b/iu.test(person.said()),
    })
    const back = await loopAfter(d, id)
    d.step(`挂断后会话的环：${String(back.loop)}（原来 ${String(loopBefore)}）`)
    await sleep(3000)
    const child = [...sessionIds(d)].find(each => !before.has(each) && each !== id)
    let calls = []
    if (child !== undefined) {
      writeFileSync(d.file('child.id'), child)
      const text = historyOf(d, 'child')
      writeFileSync(d.file('child.history.txt'), text)
      calls = callsIn(text)
    }
    d.step(`子会话：${child ?? '没有'}；它的工具调用：${calls.join('、') || '没有'}`)
    const said = saidBy(call.final, 'assistant')
    const afterWord = said.slice(said.search(WORD) + 1)
    const fails = [
      child === undefined ? '没有出现子会话' : '',
      calls.some(each => /^Files read|^Shell/u.test(each)) ? '' : '子会话没有读文件',
      WORD.test(said) ? '' : `字幕里它没有说出那个词：${said}`,
      /\d|twelve|eleven|thirteen/iu.test(afterWord) ? '' : '说出那个词之后字幕里没有一个数',
      WORD.test(persona.heard()) ? '' : '「人」听到的话里没有那个词',
      back.loop !== 'live' ? '' : '挂断后环仍是 live',
      ended ? '' : '会话历史里没有这一通的结局',
    ].filter(Boolean)
    d.step(`字母数答得对不对（12）：${String(LETTERS.test(afterWord))}`)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
