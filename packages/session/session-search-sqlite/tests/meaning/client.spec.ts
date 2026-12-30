// @module-tag slow
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { EntryId, SessionId, SessionRevision } from '@omne-harness/session-contract'
import { testingTenant } from '@omne-harness/session-contract/testing'
import { directoryOf } from '../../src/files.ts'
import {
  createSqliteHistoryIndex,
  createSqliteHistoryMeaning,
  type SqliteHistoryMeaningOptions,
} from '../../src/index.ts'
import { EVERYTHING, document } from '../support.ts'
import { temporary, writeModel } from './fixture.ts'

const live = vi.hoisted(() => ({ threads: 0 }))
vi.mock('node:worker_threads', async original => {
  const real = await original<typeof import('node:worker_threads')>()
  class Counted extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
      super(...args)
      live.threads += 1
      this.once('exit', () => {
        live.threads -= 1
      })
    }
  }
  return { ...real, Worker: Counted }
})

const TENANT = testingTenant('org_h1st0rymean000000000000000', 'acc_h1st0rymean000000000000000')
const SESSION = 'session-meaning' as SessionId
const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function standing(over: Partial<SqliteHistoryMeaningOptions> = {}) {
  const root = temporary('client')
  const index = createSqliteHistoryIndex({ root, idleMs: 100 })
  const meaning = createSqliteHistoryMeaning({
    root,
    model: { directory: writeModel(join(root, 'model')), name: 'one' },
    pieces: { characters: 60, most: 3 },
    pace: { stretchMs: 1, restTimes: 1 },
    answerWithinMs: 10_000,
    idleMs: 0,
    ...over,
  })
  closers.push(async () => {
    await Promise.all([meaning.close(), index.close()])
    rmSync(root, { recursive: true, force: true })
  })
  await index.beginRebuild(TENANT, 0)
  await index.adopt(TENANT, 1)
  let at = 0
  const say = async (count: number, text: string) => {
    const documents = Array.from({ length: count }, () => {
      at += 1
      const [position, revision] = [String(at) as EntryId, String(at) as SessionRevision]
      return { position, revision, at: 1000 + at, document: document(text) }
    })
    const through = String(at) as SessionRevision
    await index.append({ tenant: TENANT, generation: 1, session: SESSION, through, at, documents })
  }
  const { content: _, ...spec } = EVERYTHING
  const nearest = async (texts: readonly string[]) => {
    const window = { from: null, to: null }
    const request = {
      tenant: TENANT,
      generation: 1,
      texts,
      spec,
      sessions: null,
      window,
      limit: 500,
    }
    const found = await meaning.nearest(request)
    return 'failure' in found ? found.failure : found.ok
  }
  const encoded = tenantCodec.encode(TENANT)
  if (!encoded.ok) throw new Error('tenant')
  const vectorsHeld = () =>
    readdirSync(directoryOf(root, encoded.value)).filter(name => name.startsWith('n')).length > 0
  return { say, meaning, nearest, vectorsHeld }
}

it('takes in what is there and what comes while it does, then rests until it is told again', async () => {
  const s = await standing()
  await s.say(300, 'the kernel')
  const following = s.meaning.follow(TENANT)
  await s.say(5, 'the bird')
  await Promise.all([following, s.meaning.follow(TENANT)])
  expect(await s.nearest(['kernel'])).toHaveLength(305)
  await s.say(1, 'the core')
  expect(await s.nearest(['kernel'])).toHaveLength(305)
  await s.meaning.follow(TENANT)
  const found = await s.nearest(['kernel'])
  expect(found).toHaveLength(306)
  expect(found[0]).toMatchObject({ session: SESSION, match: { kind: 'message.user' } })
})

it('lets its thread, the model and the vectors go once idle, and answers from the file after', async () => {
  const s = await standing({ idleMs: 100 })
  await s.say(3, 'the kernel')
  await s.meaning.follow(TENANT)
  await vi.waitFor(() => expect(live.threads).toBe(0), { timeout: 10_000, interval: 20 })
  expect(await s.nearest(['kernel'])).toHaveLength(3)
})

it('does not keep a search waiting past its time, nor fail one where the model is not to be read', async () => {
  const late = await standing({ answerWithinMs: 0 })
  await late.say(1, 'the kernel')
  // Its thread is still to start, which takes longer than no time.
  expect(await late.nearest(['kernel'])).toBe('unavailable')
  const none = await standing({ model: { directory: '/nowhere', name: 'one' } })
  await none.say(1, 'the kernel')
  await expect(none.meaning.follow(TENANT)).rejects.toThrow()
  expect(await none.nearest(['kernel'])).toBe('unavailable')
})

it('gives up what it holds of a tenant when told, and answers nothing once closed', async () => {
  const s = await standing()
  await s.say(2, 'the kernel')
  await s.meaning.follow(TENANT)
  expect(s.vectorsHeld()).toBe(true)
  await s.meaning.drop(TENANT)
  expect(s.vectorsHeld()).toBe(false)
  await s.say(400, 'the kernel')
  const following = s.meaning.follow(TENANT)
  await s.meaning.close()
  await following
  expect(await s.nearest(['kernel'])).toBe('unavailable')
  await s.meaning.follow(TENANT)
})
