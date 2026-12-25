/** @module-tag slow */
// Slow, and asked for by name: OMNE_OWN_BOXES is a directory with two applications that do what is hard to keep out of the
// way: boxes of their own, windows in the middle of the main screen, coming to the front. Eight agents work at once.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { expect, it } from 'vitest'
import { endStarted, mayTry } from './real-apps.ts'
import { realDesktop } from './real-desktop.ts'

const [EXPOSED, PLACE] = [process.env['OMNE_EXPOSED'], process.env['OMNE_OWN_BOXES']]

it(
  'keeps boxes, new windows and what comes forward out of the way of the person',
  {
    skip: EXPOSED === undefined || PLACE === undefined,
    timeout: 200_000,
  },
  async () => {
    const logs = { boxes: join(PLACE!, 'boxes.log'), shell: join(PLACE!, 'shell.log') }
    for (const log of Object.values(logs)) rmSync(log, { force: true })
    const said = (log: string) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [])
    const papers = realpathSync(mkdtempSync(join(tmpdir(), 'own-boxes-')))
    const { helper, desktop } = realDesktop()
    const witness = spawn(EXPOSED!, [], { stdio: ['ignore', 'pipe', 'inherit'] })
    let told = ''
    let isBack = false
    witness.stdout.on('data', chunk => (told += String(chunk)))
    const over = new Promise<void>(done => witness.on('exit', () => done()))
    void over.then(() => ((isBack = true), helper.close()))
    const came: Record<string, unknown> = {}
    const scopes: string[] = []

    async function agent(scope: string, app: string, file?: string) {
      scopes.push(scope)
      const known = await desktop.identify('mine', app)
      if (known.kind === 'refused') throw new Error(JSON.stringify(known.refusal))
      const allowed = { app: known.value.key, class: known.value.class, site: null }
      const opened = await desktop.open('mine', scope, {
        allowed,
        window: null,
        ...(file && { file }),
      })
      if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
      const in_ = (window: string) => {
        const ref = async (which: RegExp) => {
          const all = await desktop.read('mine', scope, {
            allowed,
            window,
            what: 'structure',
            scope: null,
            cursor: null,
          })
          if (all.kind === 'refused') throw new Error(JSON.stringify(all.refusal))
          return which.exec(all.value.content)?.[1] ?? 'none'
        }
        const act = async (...steps: ActStep[]) => {
          const done = await desktop.act('mine', scope, { allowed, window, steps, look: false })
          if (done.kind === 'refused') return { refused: done.refusal, windows: [] }
          const { steps: ends, change } = done.value
          return { ends, windows: change?.windows ?? [] }
        }
        const press = async (name: string) => {
          const on = await ref(new RegExp(`button "${name}" .*?ref=(\\S+)`, 'u'))
          return act({ do: 'click', on, times: 1, held: [] })
        }
        return { ref, act, press }
      }
      return { ...in_(opened.value.window.window), in: in_ }
    }
    const noted = (name: string, work: () => Promise<unknown>) =>
      work().then(
        value => (came[name] = value),
        (error: unknown) => (came[name] = String(error)),
      )

    /** Presses what brings up a box, and says yes in the box. */
    const answers = async (own: Awaited<ReturnType<typeof agent>>, name: string, yes: string) => {
      const { windows, ...did } = await own.press(name)
      await sleep(500)
      const box = windows[0]?.window
      const answered = box === undefined ? 'no box was told of' : await own.in(box).press(yes)
      await sleep(500)
      return { did, windows, answered }
    }
    const boxes = async () => {
      const own = await agent('boxes', 'Trial Boxes')
      const ask = await answers(own, 'Ask', 'Yes')
      const more = await own.press('New')
      await sleep(300)
      const panel = await answers(own, 'Panel', 'Cancel')
      const front = await own.press('Front')
      await sleep(300)
      // It came forward for a moment, and is acted in as before.
      const after = await own.press('New')
      await sleep(300)
      return { ask, more, front, panel, after, said: said(logs.boxes) }
    }
    const shell = async () => {
      const own = await agent('shell', 'Trial Shell')
      await sleep(1_000)
      const line = await own.ref(/text field "Line" .*?ref=(\S+)/u)
      const did = await own.act({
        do: 'fill',
        on: line,
        text: '苹果',
        where: 'all',
        finish: 'leave',
      })
      const ask = await answers(own, 'Ask', 'Yes')
      // Each comes in the same place and as large as the one before it, that lies covered from then on.
      const more = [await own.press('New'), await own.press('New'), await own.press('New')]
      await sleep(800)
      const scrolled = await own.act({ do: 'scroll', on: null, by: 'down', pages: 1 })
      await sleep(300)
      return { did, scrolled, ask, more, said: said(logs.shell) }
    }
    const writes = async (name: string) => {
      const file = join(papers, `${name}.txt`)
      writeFileSync(file, 'old\n')
      const own = await agent(name, 'TextEdit', file)
      const wanted = Array.from({ length: 5 }, (_, at) => `${name} 第 ${String(at)} 遍\n`)
      const right: boolean[] = []
      for (const text of wanted) {
        const on = await own.ref(/text area .*?ref=(\S+)/u)
        await own.act(
          { do: 'fill', on, text, where: 'all', finish: 'stay' },
          { do: 'press', key: 's', held: ['cmd'] },
        )
        await sleep(600)
        right.push(readFileSync(file, 'utf8') === text)
      }
      return right
    }
    const counts = async () => {
      const own = await agent('sum', 'Calculator')
      for (const name of ['1', '2', 'Add', '3', '0', 'Equals']) await own.press(name)
      return (await own.ref(/"[^"\d]*(42)"/u)) === '42'
    }
    const word = async () => {
      const own = await agent('word', 'Dictionary')
      const on = await own.ref(/text field .*?ref=(\S+)/u)
      await own.act({ do: 'fill', on, text: 'harness', where: 'all', finish: 'enter' })
      await sleep(1_000)
      return (await own.ref(/(harness)/iu)) !== 'none'
    }

    try {
      const names = ['TextEdit', 'Calculator', 'Dictionary', 'TrialBoxes', 'TrialShell']
      expect(names.map(mayTry)).toEqual(names.map(() => true))
      await Promise.all([
        noted('boxes', boxes),
        noted('shell', shell),
        noted('sum', counts),
        noted('word', word),
        ...['one', 'two', 'three', 'four'].map(name => noted(name, () => writes(name))),
      ])
      for (const scope of scopes) await desktop.done('mine', scope, null)
      await sleep(1_500)
    } finally {
      endStarted()
      await sleep(500)
      await helper.close()
      if (!isBack) witness.kill('SIGTERM')
      await over
      process.stdout.write(`${JSON.stringify(came)}\n${told}\n`)
    }
    const all = [true, true, true, true, true]
    expect(came).toMatchObject({ one: all, two: all, three: all, four: all, sum: true, word: true })
    expect(came['boxes']).toMatchObject({
      said: expect.arrayContaining(['ask yes', 'front', 'panel cancel']),
    })
    expect(said(logs.boxes).filter(line => line === 'new')).toHaveLength(2)
    expect(said(logs.shell).filter(line => line === 'new')).toHaveLength(3)
    expect(came['shell']).toMatchObject({
      said: expect.arrayContaining(['line 苹果', 'scrolled', 'ask 0']),
    })
    expect(said(logs.shell)).not.toContain('covered')
    expect(told).not.toContain('露 ')
  },
)
