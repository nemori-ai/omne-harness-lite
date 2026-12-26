import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { start, computer, shot, state } from './drive.mjs'
// A walk as a person does it, in the page alone: watch, take over, write in the picture, give back, stop, help. The page is
// recorded; nothing of it may come before whoever sits at this machine.
const W = process.env.LOOK_DIR, OUT = join(W, 'run'), RECORD = true
rmSync(OUT, { recursive: true, force: true }); for (const d of ['page']) mkdirSync(join(OUT, d), { recursive: true })
const sleep = ms => new Promise(done => setTimeout(done, ms))
const mark = text => { appendFileSync(join(OUT, 'marks.jsonl'), JSON.stringify({ t: Date.now() / 1000, text }) + '\n'); console.log('# ' + text) }
const front = () => execFileSync('sh', ['-c', 'lsappinfo info -only name "$(lsappinfo front)"'], { encoding: 'utf8' }).trim().split('=')[1]?.replaceAll('"', '')
const results = []
const check = (what, ok, got = '') => { results.push({ what, ok, got: String(got).slice(0, 400) }); console.log(`${ok ? 'ok  ' : 'BAD '} ${what}${ok ? '' : ' :: ' + String(got).slice(0, 600)}`) }
let asked = 0
const ask = async (calls, wait = true) => {
  const at = asked++; appendFileSync(join(W, 'do.jsonl'), JSON.stringify({ calls, wait }) + '\n')
  if (!wait) return ''
  for (let i = 0; i < 600; i += 1) { if (existsSync(join(W, `did-${at}.json`))) { await sleep(60); return JSON.parse(readFileSync(join(W, `did-${at}.json`), 'utf8')).at(-1) } await sleep(200) }
  throw new Error('no answer')
}
const call = (command, params, wait) => ask([{ command, params }], wait)
const type = async text => { await page.locator('canvas.omne-live-picture').first().click(); await page.keyboard.press('Meta+ArrowDown'); await page.keyboard.type(text, { delay: 60 }) }
const before = front()
const [note, calc] = state.results.map(r => /window=(w\S+)/.exec(r)[1])
const { context, page, said } = await start({ width: 1120, height: 900 })
if (RECORD) {
  const cdp = await context.newCDPSession(page); let n = 0
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    const file = join(OUT, 'page', `${String((n += 1)).padStart(6, '0')}.jpg`); writeFileSync(file, Buffer.from(data, 'base64'))
    appendFileSync(join(OUT, 'page.jsonl'), JSON.stringify({ t: Date.now() / 1000, file }) + '\n'); void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 12 })
}
const press = async name => { await page.getByRole('button', { name, exact: true }).first().click({ timeout: 15000 }) }
const tab = async name => { await page.getByRole('tab', { name }).first().click(); await sleep(1200) }
const side = () => page.locator('.computer-session').innerText()
const until = async (what, holds, ms = 15000) => { const end = Date.now() + ms; let got; while (Date.now() < end) { got = await holds(); if (got) return check(what, true); await sleep(200) } check(what, false, await side()) }
const refIn = (text, role, name) => new RegExp(`- ${role} ${JSON.stringify(name)}[^\\n]*ref=(\\S+)`).exec(text)?.[1]
try {
  await computer(page); await tab(/note/)
  await sleep(1500)
  const read = await call('find', { app: 'TextEdit', window: note, query: '', role: 'text area' })
  const text = /ref=(\S+)/.exec(read)[1]
  mark('agent 在背后往一份文稿里写字，它压在别的窗口底下；侧栏里是那扇窗的活画面')
  const long = Array.from({ length: 14 }, (_, i) => ({ do: 'fill', on: text, where: 'end', text: ` Line ${i + 1} of the plan is written here.`, finish: 'stay' }))
  await call('act', { app: 'TextEdit', window: note, steps: long }, false)
  await sleep(6000)
  mark('人按「接管」：agent 停在两个键之间，人在画面里接手')
  await press('接管')
  check('接管时人的前台没换', front() === before, front())
  await until('侧栏给出交还', () => page.getByRole('button', { name: '交还', exact: true }).first().isVisible())
  await sleep(1200)
  mark('人在画面里接着写一句')
  await type('\nThe person adds this line. ')
  await sleep(1000)
  const barred = await call('read', { app: 'TextEdit', window: note })
  check('归人时 agent 看都不能看', barred.includes('the person has this window now'), barred)
  mark('人按「交还」：agent 先重新看，再接着做')
  await press('交还')
  await sleep(1500)
  const stale = await call('act', { app: 'TextEdit', window: note, steps: [{ do: 'fill', on: text, where: 'end', text: 'x', finish: 'stay' }] })
  check('交还之后不先看就动手，被挡下', /did not run|changed nothing/.test(stale), stale)
  const again = await call('read', { app: 'TextEdit', window: note })
  check('重新看，读得到人写的那句', again.includes('The person adds this line.'), again)
  mark('换到计算器那扇窗：agent 一颗颗按过去')
  await tab(/Calculator|计算器/)
  // Each by its name in either language: the application goes by that of the machine.
  const keys = async names => { for (const both of names) for (const name of both.split('|')) { const f = await call('find', { app: 'Calculator', window: calc, query: name, role: 'button' }); const ref = refIn(f, 'button', name); if (ref) { await call('act', { app: 'Calculator', window: calc, steps: [{ do: 'click', on: ref }] }); break } } }
  await keys(['Clear|清除', 'All Clear|全部清除', '1', '2', 'Multiply|乘', '3', '4', 'Equals|等于'])
  const sum = await call('read', { app: 'Calculator', window: calc })
  check('十二乘三十四', /408/.test(sum), sum)
  mark('人按「熔断」：这扇窗锁上，别的窗口照做')
  await press('熔断')
  await until('侧栏写明锁着', async () => (await side()).includes('锁着'))
  const locked = await call('read', { app: 'Calculator', window: calc })
  check('锁着时一概不做，只有人能解', locked.includes('only they can take that off'), locked)
  const other = await call('read', { app: 'TextEdit', window: note })
  check('别的窗口照做', other.includes('Quarterly note'), other)
  mark('人按「解锁」')
  await press('解锁'); await sleep(1500)
  const free = await call('read', { app: 'Calculator', window: calc })
  check('解锁之后先看再用', /408/.test(free), free)
  mark('agent 有一步过不去，出卡请人帮忙')
  const at = asked; const helping = call('handoff', { window: note, reason: '在文稿末尾签上你的名字' })
  await until('侧栏在那扇窗的页签上写着等你答复', async () => (await side()).includes('待回复'), 25000)
  await press('去等你帮忙的那扇窗')
  await until('按一下就去到等人的那扇', async () => (await side()).includes('agent 请你帮忙'))
  await sleep(2500)
  mark('人按「接管」，写完，按「交还」：这就是对那张卡的答复')
  await press('接管'); await until('这扇窗又归人', () => page.getByRole('button', { name: '交还', exact: true }).first().isVisible())
  await sleep(1000); await type('\nSigned: P.'); await sleep(1200)
  await press('交还')
  const helped = await helping
  check('原来那次请人帮忙算成了', /^done Computer handoff .*gave the window back/.test(helped), helped)
  const last = await call('read', { app: 'TextEdit', window: note })
  check('读得到人签的那一行', last.includes('Signed: P.'), last)
  mark('存盘，收工')
  await call('act', { app: 'TextEdit', window: note, steps: [{ do: 'press', key: 'cmd+s' }] })
  await sleep(2500)
} catch (error) { check('走完', false, error.stack) } finally {
  await call('act', { app: 'TextEdit', window: note, steps: [{ do: 'press', key: 'cmd+s' }] }).catch(() => {})
  await call('act', { app: 'TextEdit', window: note, steps: [{ do: 'press', key: 'cmd+w' }] }).catch(() => {})
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ results, said }, null, 2))
  writeFileSync(join(W, 'stop'), '')
  check('从头到尾人的前台没换', front() === before, front()); await shot(page, 'walk'); await context.close()
}
console.log(`${results.filter(r => r.ok).length}/${results.length}`)
process.exitCode = results.every(r => r.ok) ? 0 : 1
