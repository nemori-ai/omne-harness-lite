// @module-tag slow
// Slow: each case starts the built server in its processes.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, expect, it, vi } from 'vitest'
import { freePort, memberDir, operatorLayer, startServer, writeOperator } from './r9/support.ts'
import { externalRowDirectory } from './support/external-row.ts'

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'server-bundle-')))
afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(scratch, { recursive: true, force: true })
})

/** Every process and thread of the server writes which module files it opened. */
const OPENED = `
const { registerHooks } = require('node:module')
const { appendFileSync } = require('node:fs')
registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:')) appendFileSync(process.env.OPENED_MODULES, url + '\\n')
    return next(url, context)
  },
})
`

/** An external row that asks the kit for a contract the server runs, and stops the start when it gets another copy. */
const ASKING = `export async function row(kit) {
  const { ProtocolCallsService } = await kit.use('@omne-harness/access-cordis-contract/cordis')
  return {
    declaration: { row: 'ext', provides: [], requires: { protocolCalls: 'protocolCalls/2' } },
    plugin: {
      name: 'ext',
      inject: ['protocolCalls'],
      apply(ctx) {
        if (!(ctx.get('protocolCalls') instanceof ProtocolCallsService))
          throw new Error('the kit gave another contract')
      },
    },
  }
}`

it('serves out of the bundle: no process opens a module of ours by its own file, for an external row neither', async () => {
  const hook = join(scratch, 'opened.cjs')
  const opened = join(scratch, 'opened.txt')
  writeFileSync(hook, OPENED)
  vi.stubEnv('NODE_OPTIONS', `--require ${hook}`)
  vi.stubEnv('OPENED_MODULES', opened)
  const stateRoot = join(scratch, 'state')
  mkdirSync(stateRoot)
  const operatorPath = join(scratch, 'operator.json')
  const port = await freePort()
  const { ops } = operatorLayer({ storageRoot: join(stateRoot, 'storage'), port }) as {
    ops: unknown[]
  }
  const release = JSON.parse(
    readFileSync(join(memberDir, 'config/serve.distribution.json'), 'utf8'),
  ) as { rows: { id: string }[] }
  const directory = externalRowDirectory(scratch, { 'row.mjs': ASKING })
  const row = { id: 'ext', directory, config: {} }
  writeOperator(operatorPath, {
    ops: [...ops, { kind: 'insert', after: release.rows.at(-1)!.id, row }],
  })
  const server = await startServer({ stateRoot, operatorPath, port, workers: 1 })
  const outcome = await server.stop()
  expect(outcome.code).toBe(0)
  expect(outcome.stdout.includes('"admission":"admitted"')).toBe(true)
  expect(`${outcome.stdout}${outcome.stderr}`.includes('the kit gave another contract')).toBe(false)

  const dist = pathToFileURL(`${realpathSync(join(memberDir, 'dist'))}/`).href
  const files = new Set(readFileSync(opened, 'utf8').trim().split('\n'))
  const ours = [...files].filter(url => !url.includes('/node_modules/') && url.includes('/dist/'))
  const own = ours
    .filter(url => !url.startsWith(`${dist}bundle/`))
    .map(url => url.replace(dist, ''))
  expect(own.sort()).toEqual([
    'bin.js',
    'built-code.js',
    'compile-cache.js',
    'running-code.js',
    'storage-worker.js',
  ])
  expect(ours.length).toBeGreaterThan(own.length)
}, 120_000)

const bundle = join(memberDir, 'dist', 'bundle')
const texts = (): string[] =>
  readdirSync(bundle).map(file => readFileSync(join(bundle, file), 'utf8'))

it('says no address of the machine it was built on', () => {
  const root = realpathSync(join(memberDir, '..', '..'))
  expect(texts().filter(text => text.includes(root))).toHaveLength(0)
})

it('looks a module up by a name it is given in one place, which knows what is built in', () => {
  const byName = texts().flatMap(
    text => text.match(/\bimport\([^"'\n]*\b(?:specifier|name)\)/g) ?? [],
  )
  expect(byName).toHaveLength(1)
})
