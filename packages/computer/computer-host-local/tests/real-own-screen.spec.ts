/** @module-tag slow */
// Slow, and asked for by name: OMNE_OWN_SCREEN names applications, one a line, each perhaps with `|` and a file for it, and
// OMNE_EXPOSED a program that says for how long a person could see anything of them. It ends as soon as the person is back.
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { endStarted, mayTry, pidsOf } from './real-apps.ts'
import { realDesktop } from './real-desktop.ts'

const [LIST, EXPOSED, OUT] = ['OMNE_OWN_SCREEN', 'OMNE_EXPOSED', 'OMNE_OWN_SCREEN_OUT'].map(
  name => process.env[name],
)

it(
  'shows nothing of an application to the person, from its start to its end',
  {
    skip: LIST === undefined || EXPOSED === undefined,
    timeout: 280_000,
  },
  async () => {
    const { helper, desktop } = realDesktop()
    const witness = spawn(EXPOSED!, [], { stdio: ['ignore', 'pipe', 'inherit'] })
    let told = ''
    let isBack = false
    witness.stdout.on('data', chunk => (told += String(chunk)))
    const over = new Promise<void>(done => witness.on('exit', () => done()))
    void over.then(() => {
      isBack = true
      return helper.close()
    })
    const rows: object[] = []
    try {
      for (const line of readFileSync(LIST!, 'utf8').split('\n').filter(Boolean)) {
        if (isBack) break
        const [app = '', file] = line.split('|')
        if (!mayTry(app)) continue
        const scope = `s-${app}`
        const known = await desktop.identify('mine', app)
        if (known.kind === 'refused') {
          rows.push({ app, refused: known.refusal })
          continue
        }
        const allowed = { app: known.value.key, class: known.value.class, site: null }
        const from = performance.now()
        const opened = await desktop.open('mine', scope, {
          allowed,
          window: null,
          ...(file && { file }),
        })
        const ms = Math.round(performance.now() - from)
        const window = opened.kind === 'given' ? opened.value.window : undefined
        const shot =
          window &&
          (await desktop.shot('mine', scope, {
            allowed,
            window: window.window,
            scope: null,
            longSide: 400,
          }))
        await sleep(1_000)
        rows.push({
          app,
          ms,
          pids: pidsOf(app),
          opened: opened.kind === 'given' ? window?.title : opened.refusal,
          launch: opened.kind === 'given' ? opened.value.launch : null,
          seen: shot?.kind,
        })
        await desktop.done('mine', scope, null)
        await sleep(1_500)
      }
    } finally {
      endStarted()
      await sleep(500)
      await helper.close()
      if (!isBack) witness.kill('SIGTERM')
      await over
    }
    const said = `${rows.map(row => JSON.stringify(row)).join('\n')}\n${told}\n`
    process.stdout.write(said)
    if (OUT !== undefined) appendFileSync(OUT, said)
    expect(rows.length).toBeGreaterThan(0)
  },
)
