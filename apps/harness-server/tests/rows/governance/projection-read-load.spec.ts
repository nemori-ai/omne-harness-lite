import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { PROJECTION_READ_MEMBERS } from '../../../src/rows/governance/storage-combinations.ts'
import { governanceStorageMaterials } from '../../../src/rows/governance/storage-materials.ts'

const LOADS = `
import { registerHooks } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
const loaded = []
registerHooks({ load(url, context, next) { loaded.push(url); return next(url, context) } })
for (const url of workerData) await import(url)
parentPort.postMessage(loaded)
`

const loadedBy = (urls: readonly string[]) =>
  new Promise<readonly string[]>((resolve, reject) => {
    const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(LOADS)}`), {
      workerData: urls,
    })
    worker.once('message', resolve)
    worker.once('error', reject)
  })

/** A reader thread loads these before its first read, and an account has only a few readers. */
it('the projection read loads what its members use, not the implementation of Tool or the adapters of Session', async () => {
  const { participants } = governanceStorageMaterials(
    { kind: 'unavailable', diagnostic: 'none' },
    {
      participants: [],
      migrations: [],
    },
  )
  const members = participants.filter(each => PROJECTION_READ_MEMBERS.includes(each.participant))
  expect(members.length).toBeGreaterThan(10)
  const loaded = await loadedBy(members.map(each => each.moduleUrl))
  const whole = loaded.filter(url =>
    /\/(tool\/tool|session\/session-adapters)\/dist\/(index|cordis|runtime)\.js$/u.test(url),
  )
  expect(whole).toEqual([])
})
