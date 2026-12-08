// J-LV06 on the desktop, real gpt-live-1.1: during a call the server process is killed; after the grace the
// microphone goes off and the app says the call broke. The server comes back on the same state: the history has
// what was transcribed before, a typed message finds the loop the session had, and a new call comes up.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from './desk.mjs'
import { TREE, journey, sleep } from './lib.mjs'
import {
  callAndHangUp,
  ended,
  history,
  keepHistory,
  loopOf,
  prepare,
  saidBy,
  terminals,
  transcript,
  type,
} from './live-desk.mjs'

const CALLS = process.env.LV_CALLS ?? join(TREE, 'tmp/live-line/logs/304/calls.md')

await journey('lv-c6', 'J-LV06 服务端够不着（真实上游）', async d => {
  const { page, snap, id, desk } = await prepare(
    d,
    'lv-c6',
    [
      { silence: 5 },
      { say: 'Hello there. My favorite color is teal. Please say hello back to me.' },
      { silence: 12 },
    ],
    { loop: true },
  )
  try {
    const mic = page.getByRole('img', { name: '麦克风开着' })
    const pressed = Date.now()
    await page.getByRole('button', { name: '通话' }).click()
    d.step('人按「通话」')
    await expect(mic).toBeVisible({ timeout: 60_000 })
    const micMs = Date.now() - pressed
    d.step(`麦克风开着：按下之后 ${String(micMs)} ms`)
    for (let turn = 0; turn < 60; turn += 1) {
      if (saidBy(await transcript(page), 'assistant').length > 5) break
      await sleep(500)
    }
    await sleep(2000)
    const spoken = await transcript(page)
    d.step(
      `停服务端之前的字幕：人「${saidBy(spoken, 'user')}」；它「${saidBy(spoken, 'assistant')}」`,
    )
    await snap('in-call')

    // The supervisor first, so it does not start the server again; then the process that serves.
    const supervisor = d.pid()
    const server = d.listener()
    const killedAt = Date.now()
    for (const pid of [supervisor, server])
      if (pid !== undefined && pid > 1 && d.alive(pid)) process.kill(pid, 'SIGKILL')
    d.step(`停服务端：kill -9 监督进程 ${String(supervisor)} 与服务进程 ${String(server)}`)
    await snap('server-killed')
    await expect(mic).toBeHidden({ timeout: 40_000 })
    const offMs = Date.now() - killedAt
    const notice = (await page.getByText(/通话断了/u).allInnerTexts()).join(' / ')
    d.step(`麦克风熄灭：停之后 ${String(offMs)} ms；界面写：${notice || '没写'}`)
    await snap('call-broke')
    appendFileSync(
      CALLS,
      `| ${d.dir.split('/').at(-1)} broke | ${new Date(pressed).toISOString()} | ${new Date().toISOString()} | ${((Date.now() - pressed) / 1000).toFixed(1)}（接通着到熄 ${((Date.now() - pressed - micMs) / 1000).toFixed(1)}） |\n`,
    )

    const again = await d.serve()
    d.step(`服务端起回来（同一个状态目录）：${JSON.stringify(again)}`)
    await sleep(5000)
    const text = keepHistory(d)
    const before = text.split(/^#\d+ /mu).filter(part => /caller said|model said/u.test(part))
    d.step(
      `历史里断开前转写出来的话 ${String(before.length)} 条：${before
        .slice(0, 6)
        .map(p => p.replace(/^[^\]]*\]: /u, '').trim())
        .join(' | ')}`,
    )
    const loop = await loopOf(d, id)
    d.step(`起回来之后会话的环：${String(loop)}`)
    await snap('server-back')

    const runs = terminals(history(d)).length
    await type(page, '只在这个工作目录里做：只回答「在」。')
    d.step('人打字：只在这个工作目录里做：只回答「在」。')
    await ended(d, runs + 1, 4)
    const after = history(d)
    const tail = after.slice(after.lastIndexOf('只回答「在」'))
    d.step(
      `这一轮：${terminals(after).at(-1) ?? '没有结束'}；之后会话的环：${String(await loopOf(d, id))}`,
    )
    const told = [
      ...tail.matchAll(/^#\d+ (message\.(assistant|system_reminder|delivered)): ([^\n]*)/gmu),
    ]
      .map(match => `${match[1]}: ${match[3].slice(0, 160)}`)
      .slice(0, 8)
    d.step(`这一轮之后的消息：${told.join(' | ')}`)
    await snap('typed-after-restart')
    if (terminals(after).length === runs) {
      await ended(d, runs + 2, 3)
      d.step(`再等一轮：${terminals(history(d)).at(-1) ?? ''}`)
    }

    const next = await callAndHangUp(d, page, snap, {
      label: 'again',
      seconds: 45,
      settleMs: 3000,
      until: lines => saidBy(lines, 'assistant').length > 5,
    })
    d.step(
      `新的一通：人「${saidBy(next.final, 'user')}」；它「${saidBy(next.final, 'assistant')}」`,
    )
    keepHistory(d)
    const fails = [
      offMs <= 15_000 ? '' : `麦克风熄灭用了 ${String(offMs)} ms`,
      notice !== '' ? '' : '界面没有写通话断了',
      before.length > 0 ? '' : '历史里没有断开前转写出来的话',
      saidBy(next.final, 'assistant').length > 5 ? '' : '新的一通没有接上',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
