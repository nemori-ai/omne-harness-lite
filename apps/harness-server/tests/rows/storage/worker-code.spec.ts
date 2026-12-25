import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterAll, describe, expect, it } from 'vitest'
import { sessionStorageMaterials } from '@omne-harness/session-storage-sql'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { productionStorageCatalog } from '../../../dist/rows/storage/production-catalog.js'
import { builtWorkerCode, type WorkerCodeRecord } from '../../../dist/rows/storage/worker-code.js'

const roots: string[] = []

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const BUILT_AT = new Date('2026-12-01T00:00:00Z')
const LATER = new Date('2026-12-02T00:00:00Z')

/** A dist beside one package, as a checkout has them, with every file as old as the build. */
function checkout(): Readonly<{ dist: URL; input: string }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worker-code-')))
  roots.push(root)
  mkdirSync(join(root, 'dist'))
  mkdirSync(join(root, 'package'))
  const input = join(root, 'package', 'a.js')
  writeFileSync(input, 'old')
  writeFileSync(join(root, 'dist', 'storage-worker.js'), 'built')
  const record = join(root, 'dist', 'storage-worker.json')
  writeFileSync(
    record,
    JSON.stringify({ digest: sha('built'), inputs: { '../package/a.js': sha('old') } }),
  )
  for (const file of [input, record]) utimesSync(file, BUILT_AT, BUILT_AT)
  return { dist: pathToFileURL(`${join(root, 'dist')}/`), input }
}

describe('the storage threads’ code of a build', () => {
  it('is used while its inputs are the ones it was built from', () => {
    const { dist, input } = checkout()
    const built = {
      kind: 'built',
      workerCode: { moduleUrl: new URL('storage-worker.js', dist).href, digest: sha('built') },
    }
    expect(builtWorkerCode(dist)).toEqual(built)
    utimesSync(input, LATER, LATER)
    expect(builtWorkerCode(dist)).toEqual(built)
    rmSync(input)
    expect(builtWorkerCode(dist)).toEqual(built)
  })

  it('is not used once a package was built again with other code', () => {
    const { dist, input } = checkout()
    writeFileSync(input, 'new')
    utimesSync(input, LATER, LATER)
    expect(builtWorkerCode(dist)).toEqual({ kind: 'stale', file: '../package/a.js' })
  })

  it('is absent when the build made none', () => {
    const { dist } = checkout()
    rmSync(new URL('storage-worker.json', dist))
    expect(builtWorkerCode(dist)).toEqual({ kind: 'absent' })
  })
})

const RECORD = JSON.parse(
  readFileSync(new URL('../../../dist/storage-worker.json', import.meta.url), 'utf8'),
) as WorkerCodeRecord

const COUNTING = `
const { workerData } = require('node:worker_threads')
const { registerHooks } = require('node:module')
const opened = new Set()
registerHooks({
  load(url, context, next) {
    if (url.startsWith('file:')) opened.add(url)
    return next(url, context)
  },
})
process.on('exit', () => require('node:fs').writeFileSync(workerData.out, JSON.stringify([...opened])))
import(workerData.moduleUrl)
`

describe('the built file of this release', () => {
  it('holds its modules whole: a thread that loads them all opens no other module file', async () => {
    const code = builtWorkerCode()
    if (code.kind !== 'built') throw new Error(code.kind)
    const { moduleUrl } = code.workerCode
    const built = new Set<string>(RECORD.modules)
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'worker-code-')))
    roots.push(root)
    const out = join(root, 'opened.json')
    const worker = new Worker(COUNTING, {
      eval: true,
      argv: ['reader'],
      workerData: { moduleUrl, out, generation: 1, statementReadings: false },
    })
    const refused: unknown[] = []
    let seq = 0
    for (const key of built) {
      const [codeDigest, told] = key.split('?')
      const answered = once(worker, 'message')
      seq += 1
      worker.postMessage({
        generation: 1,
        seq,
        token: 'load',
        request: {
          kind: 'load',
          handler: {
            moduleUrl: `file:///not-there.js${told === undefined ? '' : `?${told}`}`,
            codeDigest,
          },
        },
      })
      const [{ reply }] = await answered
      if (reply.kind !== 'loaded') refused.push(reply)
    }
    const left = once(worker, 'exit')
    worker.postMessage({ generation: 1, seq: seq + 1, token: 'load', request: { kind: 'close' } })
    await left
    expect(refused).toEqual([])
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual([moduleUrl])
  }, 60_000)

  it('tells each module what its address says: a limit or a generation that got lost would read as none', async () => {
    const { participants } = (await productionStorageCatalog()) as SqlMaterialCatalog
    const told = participants.flatMap(({ codeDigest, moduleUrl }) => {
      const { pathname, search } = new URL(moduleUrl)
      return RECORD.modules.includes(`${codeDigest}${search}`) && search !== ''
        ? [`${pathname.slice(pathname.indexOf('/dist/') + 1)}${search}`]
        : []
    })
    const text = readFileSync(new URL('../../../dist/storage-worker.js', import.meta.url), 'utf8')
    expect(told.length).toBeGreaterThan(0)
    expect(told.filter(address => !text.includes(JSON.stringify(address)))).toEqual([])
  })

  it('holds every module of the domains a session is kept in', () => {
    const { participants, migrations, readHandlers } = sessionStorageMaterials({
      readOutputLimitBytes: 1,
    })
    const digests = [
      ...participants.map(item => item.codeDigest),
      ...migrations.map(item => item.checksum),
      ...readHandlers.map(item => item.codeDigest),
    ]
    expect(digests.filter(digest => !RECORD.modules.includes(digest))).toEqual([])
  })
})
