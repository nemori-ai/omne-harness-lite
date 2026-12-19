// The two long turns of #2381 (C25) with a real model, filmed in the desktop app: a program the model thinks long
// about (J1), and a long Chinese report written into a file (J2). A turn passes when it ends without a length
// failure and the workspace holds what was asked, judged from the workspace and never from what the agent said.
// The record says where a reply was cut, which tool calls were cut in part, and how the report was written.
// usage: L_TREE=<tree> L_FILM=<dir> [LONG_MODEL=<route>] node --env-file=<.env> long-turns.mjs <run dir>
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pendingCards, reply } from './cards.mjs'
import { openDesk, signIn } from './desk.mjs'
import { judgeReport, REPORT_ASK } from './files-journeys.mjs'
import { journey, sleep } from './lib.mjs'

const key = process.env.OPENROUTER_API_KEY ?? ''
delete process.env.OPENROUTER_API_KEY
const MODEL = process.env.LONG_MODEL ?? 'minimax/minimax-m4'
const CAP_USD = Number(process.env.LONG_CAP_USD ?? 50)
const FRAMES = process.env.L_FRAMES

const SCHEME_ASK =
  "在工作区里用 Node.js 写一个小型 Scheme 解释器 scheme.mjs：`node scheme.mjs <文件>` 读一个程序文件，依次求值顶层表达式，display 与 newline 写到标准输出。要支持：整数、#t 与 #f、字符串、符号；define（变量与函数的简写）、lambda（闭包）、if、cond（含 else）、let、let*、letrec、begin、set!、quote 与 ' 简写、and、or；内建 + - * / = < > <= >= not car cdr cons list null? pair? length append display newline。display 一个表写成 (1 2 3)，#t 与 #f 原样写，字符串不带引号。尾调用不能爆栈：(define (loop n) (if (= n 0) 'done (loop (- n 1)))) (display (loop 1000000)) 要能跑完。写完自己用几个例子测一遍。"

const SCHEME_PROBE = `(define (fib n) (if (< n 2) n (+ (fib (- n 1)) (fib (- n 2)))))
(display (fib 20)) (newline)
(define (make-counter) (let ((n 0)) (lambda () (set! n (+ n 1)) n)))
(define c (make-counter))
(c) (c)
(display (c)) (newline)
(define (count n acc) (if (= n 0) acc (count (- n 1) (+ acc 1))))
(display (count 1000000 0)) (newline)
(letrec ((ev? (lambda (n) (if (= n 0) #t (od? (- n 1)))))
         (od? (lambda (n) (if (= n 0) #f (ev? (- n 1))))))
  (display (ev? 10001)))
(newline)
(display (append (list 1 2) '(3 4))) (newline)
(display (length (cons 'a '(b c)))) (newline)
(display (cond ((> 1 2) "no") (else "yes"))) (newline)
(let* ((x 2) (y (* x 3))) (display (+ x y))) (newline)
(display (and 1 2 #f)) (newline)
`
const SCHEME_WANT = ['6765', '3', '1000000', '#f', '(1 2 3 4)', '3', 'yes', '8', '#f']

const json = text => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

if (process.argv[1] === import.meta.filename)
  await journey('long-turns', '真模型的两次长回合：长推理的程序与长报告（C25）', async d => {
    if (key === '') throw new Error('this process has no OPENROUTER_API_KEY')
    const omne = args => json(d.omne(args).stdout)
    const checks = []
    const check = (name, ok, detail) => {
      checks.push(ok)
      d.step(
        `${ok ? '成立' : '不成立'}：${name}${detail ? `（${String(detail).slice(0, 400)}）` : ''}`,
      )
    }

    await d.up({ key })
    const root = realpathSync(join(d.dir, 'workspace'))
    const reg = omne(['workspace', 'register', root])?.body ?? {}
    // A fresh tenant opens its governance a few seconds after login; a create that names a model answers
    // basis-unavailable until then (#1596). It is waited for, for at most a minute.
    const opened = async name => {
      const create = () =>
        omne([
          'create-session',
          '--definition',
          'coding',
          '--workspace',
          String(reg.workspace),
          '--instance',
          String(reg.instance),
          '--model',
          MODEL,
        ])
      const until = Date.now() + 60_000
      let made = create()
      while (made?.outcome === 'basis-unavailable' && Date.now() < until) {
        await sleep(2000)
        made = create()
      }
      const id = made?.body?.session
      if (typeof id !== 'string') throw new Error(`no session: ${JSON.stringify(made)}`)
      writeFileSync(d.file(`${name}.id`), id)
      return id
    }
    const spent = () =>
      Number(
        omne([
          'query-usage',
          '--since',
          '2026-01-01T00:00:00Z',
          '--before',
          '2027-12-31T00:00:00Z',
          '--zone',
          'UTC',
        ])?.body?.total?.cost?.sums?.[0]?.known ?? 0,
      )
    const ended = name => (d.history(name).match(/^#\d+ run\.terminal:/gmu) ?? []).length
    const once = card =>
      (card?.question?.options ?? []).find(o => o.role === 'approve' && o.offered && !o.lasting)?.id

    const desk = await openDesk(d, 'desk').catch(async failure => {
      await d.down()
      throw failure
    })
    const { page } = desk
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await signIn(d, page)
    // L_FRAMES: a directory for one JPEG of the window every few seconds, for a film made afterwards; Playwright's
    // own recording leaves the Electron page without its URL, and the journey could not find its window.
    let frames = 0
    const frame = async () => {
      if (FRAMES === undefined) return
      frames += 1
      const path = join(FRAMES, `frame-${String(frames).padStart(5, '0')}.jpg`)
      await page.screenshot({ type: 'jpeg', quality: 60, path }).catch(() => undefined)
    }

    /** Opens the newest session in the list, says `text` as the person, lets through what it asks, waits. */
    const turn = async (name, text, minutes) => {
      await opened(name)
      await sleep(3000)
      await page.reload().catch(() => undefined)
      await frame()
      await page.locator('.omne-session-item').first().click({ timeout: 60_000 })
      await sleep(2000)
      const before = ended(name)
      d.say(name, text)
      const until = Date.now() + minutes * 60_000
      let looked = 0
      while (Date.now() < until && ended(name) === before) {
        const card = pendingCards(d, name)[0]?.card
        if (card !== undefined) reply(d, card, String(once(card)), `long-${String(Date.now())}`)
        if (Date.now() - looked >= 60_000) {
          looked = Date.now()
          const cost = spent()
          if (cost >= CAP_USD) {
            d.step(`花费 ${String(cost)} 美元到了上限 ${String(CAP_USD)}，停服务`)
            await d.down()
            throw new Error(`the spend cap of ${String(CAP_USD)} USD was reached`)
          }
        }
        await frame()
        await sleep(5000)
      }
      await sleep(4000)
      await frame()
      await desk.shot(`${name}-end`)
      const history = d.history(name)
      writeFileSync(d.file(`${name}-history.txt`), history)
      const terminal = history.match(/^#\d+ run\.terminal:.*$/gmu) ?? []
      const cuts =
        history.match(/^#\d+ message\.system_reminder: Your previous reply stopped at[^\n]*/gmu) ??
        []
      const usage = omne([
        'query-usage',
        '--since',
        '2026-01-01T00:00:00Z',
        '--before',
        '2027-12-31T00:00:00Z',
        '--zone',
        'UTC',
        '--session',
        d.read(`${name}.id`).trim(),
      ])?.body?.total
      d.step(
        `${name}：${String(terminal.length - before)} 轮结束；截断提醒 ${String(cuts.length)} 条；模型调用 ${String(usage?.calls)}；花费 ${String(usage?.cost?.sums?.[0]?.known)}`,
      )
      for (const cut of cuts) d.step(`  截断：${cut.slice(0, 300)}`)
      return { history, terminal: terminal.slice(before), cuts }
    }

    try {
      const j1 = await turn('j1', SCHEME_ASK, 30)
      check('J1 这一轮结束了', j1.terminal.length > 0, j1.terminal.at(-1))
      check(
        'J1 没有因为长度失败',
        !/over-limit|over-buffer|tool-arguments-over|reasoning-over/u.test(j1.terminal.join('\n')),
        j1.terminal.at(-1),
      )
      const program = join(root, 'scheme.mjs')
      const probe = join(d.dir, 'probe.scm')
      writeFileSync(probe, SCHEME_PROBE)
      const ran = existsSync(program)
        ? spawnSync(process.execPath, [program, probe], { encoding: 'utf8', timeout: 60_000 })
        : { status: null, stdout: '', stderr: 'no scheme.mjs' }
      const out = (ran.stdout ?? '')
        .trim()
        .split('\n')
        .map(line => line.trim())
      check(
        'J1 的解释器在没见过的程序上输出对',
        ran.status === 0 && out.join('|') === SCHEME_WANT.join('|'),
        `${String(ran.status)} ${out.join('|')} ${(ran.stderr ?? '').slice(0, 200)}`,
      )
      if (j1.cuts.length > 0)
        check(
          'J1 截断之后这一轮接着走到了结束',
          j1.terminal.some(line => /ended: completed/u.test(line)),
          j1.terminal.at(-1),
        )

      const j2 = await turn('j2', REPORT_ASK, 45)
      check('J2 这一轮结束了', j2.terminal.length > 0, j2.terminal.at(-1))
      check(
        'J2 没有因为长度失败',
        !/over-limit|over-buffer|tool-arguments-over|reasoning-over/u.test(j2.terminal.join('\n')),
        j2.terminal.at(-1),
      )
      const report = existsSync(join(root, 'report.md'))
        ? readFileSync(join(root, 'report.md'), 'utf8')
        : ''
      const judged = judgeReport(report)
      check('J2 的报告十二章齐、没有短章', judged.ok, JSON.stringify(judged.facts))
      const appends = (
        j2.history.match(/"key":"mode","value":\{"kind":"string","value":"append"\}/gu) ?? []
      ).length
      d.step(`J2：追加 ${String(appends)} 次，报告 ${String(judged.facts.bytes)} 字节`)
    } finally {
      await desk.close?.()
      await d.down()
    }
    return checks.every(Boolean)
      ? { result: '走通' }
      : { result: '有不成立', where: 'see record.md' }
  })
