// What a child of the daemon says while it starts: loading its modules holds the main thread, so no timer runs then.
import { fork } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, expect, it } from 'vitest'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'start-beat-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const MODULES = 6
const beat = pathToFileURL(join(import.meta.dirname, '../src/start-beat.ts')).href
for (let at = 0; at < MODULES; at += 1)
  writeFileSync(
    join(dir, `slow-${at}.cjs`),
    `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
${at + 1 < MODULES ? `require('./slow-${at + 1}.cjs')` : ''}
`,
  )
writeFileSync(
  join(dir, 'entry.mjs'),
  `import { beginStartBeat, endStartBeat } from ${JSON.stringify(beat)}
beginStartBeat(process.argv.slice(2), 100)
await import('./slow-0.cjs')
process.send({ loaded: true })
setTimeout(() => {
  endStartBeat()
  process.send({ ended: true })
  setTimeout(() => process.exit(0), 400)
}, 400)
`,
)

function saidBy(args: readonly string[]): Promise<unknown[]> {
  const said: unknown[] = []
  const child = fork(join(dir, 'entry.mjs'), [...args])
  child.on('message', message => said.push(message))
  return new Promise(resolve => child.once('exit', () => resolve(said)))
}
const isBeat = (said: unknown) => (said as { control?: unknown }).control === 'starting'

it('says it is starting while its modules load and while it waits, and nothing once the start ended', async () => {
  const said = await saidBy(['serve', '--role', 'worker'])
  const loaded = said.findIndex(each => (each as { loaded?: true }).loaded)
  const ended = said.findIndex(each => (each as { ended?: true }).ended)
  expect(said.slice(0, loaded).filter(isBeat).length).toBeGreaterThanOrEqual(3)
  expect(said.slice(loaded, ended).filter(isBeat).length).toBeGreaterThanOrEqual(1)
  expect(said.slice(ended).filter(isBeat)).toEqual([])
})

it('says nothing when it is no child of a daemon', async () => {
  expect((await saidBy(['serve'])).filter(isBeat)).toEqual([])
})
