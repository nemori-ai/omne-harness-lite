// J-LV05 on the desktop, real gpt-live-1.1: a long turn runs, the person presses 通话 and waits; the call comes
// up after the turn ended and its answer was written. Then again with 停下这一轮并通话: the turn stops, the call
// comes up.
import { expect } from './desk.mjs'
import { journey, sleep } from './lib.mjs'
import {
  callAndHangUp,
  ended,
  history,
  keepHistory,
  loopAfter,
  prepare,
  saidBy,
  terminals,
  type,
} from './live-desk.mjs'
import { answerOnPage, cardsOf } from './scenario.mjs'

const LONG =
  '只在这个工作目录里做：先在终端里运行 sleep 45，再写一个 300 行的文件 numbers.txt（每行一个数，从 1 到 300），最后数一下它的行数，告诉我结果。'
const LONGER = '只在这个工作目录里做：先在终端里运行 sleep 90，再告诉我工作目录里有哪些文件。'
const take = { mark: () => undefined }

await journey('lv-c5', 'J-LV05 agent 正忙时通话（真实上游）', async d => {
  const { page, snap, desk, id } = await prepare(
    d,
    'lv-c5',
    [
      { silence: 10 },
      { say: 'What did you just finish doing? Tell me in one sentence.' },
      { silence: 14 },
    ],
    { loop: true },
  )
  try {
    const busyText = page.getByText('这一轮结束后接通')
    const stopAndCall = page.getByRole('button', { name: /停下.*通话/u })
    const answerCards = async () => {
      if (cardsOf(d, 'main').length > 0) await answerOnPage(d, page, take)
    }

    // 1: the person waits.
    await type(page, LONG)
    d.step(`人打字：${LONG}`)
    await expect(page.getByRole('button', { name: /停止/u }).first()).toBeVisible({
      timeout: 30_000,
    })
    await sleep(2000)
    await answerCards()
    const runsBefore = terminals(history(d)).length
    let busySeen = false
    let stopSeen = false
    let atConnect
    const waited = await callAndHangUp(d, page, snap, {
      label: 'wait',
      seconds: 150,
      connectMs: 180_000,
      settleMs: 4000,
      until: lines => saidBy(lines, 'assistant').length > 20,
      onPressed: async () => {
        await expect(busyText).toBeVisible({ timeout: 15_000 })
        busySeen = true
        stopSeen = await stopAndCall.isVisible()
        d.step(`界面：「这一轮结束后接通」在；「停下并通话」在：${String(stopSeen)}`)
        await snap('wait-busy')
        for (let turn = 0; turn < 60; turn += 1) {
          if (await page.getByRole('img', { name: '麦克风开着' }).isVisible()) break
          if (turn % 5 === 0) await answerCards()
          await sleep(3000)
        }
      },
      onConnected: async () => {
        const text = history(d)
        atConnect = { runs: terminals(text).length, last: terminals(text).at(-1) ?? '' }
        d.step(
          `接通时：这一轮之前结束的轮 ${String(runsBefore)}，现在 ${String(atConnect.runs)}；${atConnect.last}`,
        )
      },
    })
    const said = saidBy(waited.final, 'assistant')
    d.step(`它在字幕里说的：${said}`)
    d.record(`\n字幕原文（等）：\n${waited.final.map(l => `- ${l.role}：${l.text}`).join('\n')}\n`)
    const reply = [...history(d).matchAll(/^#\d+ message\.assistant: ([^\n[]+)$/gmu)]
      .map(match => match[1])
      .find(text => /300/u.test(text))
    d.step(`那一轮的答复：${reply ?? '没找到含 300 的答复'}`)

    // 2: the person stops the turn and calls. Once the call's own round ended, a typed line is a plain turn.
    const hungUpRuns = atConnect?.runs ?? 0
    await ended(d, hungUpRuns + 1, 2)
    const restored = await loopAfter(d, id)
    d.step(
      `挂断之后通话那一轮结束了：${terminals(history(d)).at(-1) ?? ''}；环 ${String(restored.loop)}`,
    )
    const before2 = terminals(history(d)).length
    await type(page, LONGER)
    d.step(`人打字：${LONGER}`)
    for (let turn = 0; turn < 40; turn += 1) {
      const text = history(d)
      if (/\[tool call [^\n]*sleep 90/u.test(text.slice(text.lastIndexOf(LONGER)))) break
      await answerCards()
      await sleep(1500)
    }
    d.step('那一轮已在跑：它调了 sleep 90')
    let stopped = false
    const cut = await callAndHangUp(d, page, snap, {
      label: 'stop',
      // The looped voice asks once in each 28 s: room for one question after the call comes up.
      seconds: 120,
      connectMs: 90_000,
      settleMs: 3000,
      until: lines => saidBy(lines, 'assistant').length > 10,
      onPressed: async () => {
        await expect(stopAndCall).toBeVisible({ timeout: 15_000 })
        await snap('stop-offered')
        await stopAndCall.click()
        stopped = true
        const clicked = Date.now()
        d.step('人点「停下这一轮并通话」')
        for (let turn = 0; turn < 60 && terminals(history(d)).length <= before2; turn += 1)
          await sleep(1000)
        d.step(`那一轮结束：点之后约 ${String(Math.round((Date.now() - clicked) / 1000))} s`)
      },
    })
    const text = keepHistory(d)
    const after2 = terminals(text).slice(before2)
    d.step(`停下之后结束的轮：${after2.join('；')}`)
    d.step(`它在字幕里说的：${saidBy(cut.final, 'assistant')}`)
    const fails = [
      busySeen ? '' : '没有显示「这一轮结束后接通」',
      stopSeen ? '' : '等的时候没有「停下并通话」',
      atConnect !== undefined && atConnect.runs > runsBefore && /completed/u.test(atConnect.last)
        ? ''
        : `接通时那一轮还没正常结束：${String(atConnect?.last)}`,
      reply !== undefined ? '' : '那一轮没有写出答复',
      /file|lines|number|wrote|written|creat|count|300|文件|行/iu.test(said)
        ? ''
        : '字幕里它的答复与刚才的任务无关',
      stopped && /cancelled|interrupted|stopped/u.test(after2[0] ?? '')
        ? ''
        : `停下之后那一轮没有被停：${after2.join('；')}`,
      saidBy(cut.final, 'assistant').length > 0 ? '' : '停下之后通话没有接上（字幕里它没说话）',
    ].filter(Boolean)
    return fails.length === 0
      ? { result: '走通', where: '' }
      : { result: '走不通', where: fails.join('；') }
  } finally {
    await desk.close()
  }
})
