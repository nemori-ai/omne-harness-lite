// @module-tag slow
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LAB_SLOT_HEADER } from '../../src/route-request.ts'
import { place, roundOf, startLabDaemon, type LabDaemon } from '../support/lab-placement.ts'

const WORDS = '把这句话答了 placement'
const SCRIPT = { steps: [{ when: { has: [WORDS] }, say: '答了。' }] }

describe('a lab daemon that sends a request to the slot it names', () => {
  let lab: LabDaemon
  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'lab-placement', script: SCRIPT })
  }, 240_000)
  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it(
    'has one worker hold the unit of a tenant and of both its sessions, the ledger says',
    { tags: ['slow'], timeout: 120_000 },
    async () => {
      const world = await place(lab, 'together', 'one')
      expect(await world.holders()).toEqual({
        tenant: 'worker-1',
        first: 'worker-1',
        second: 'worker-1',
      })
    },
  )

  it(
    'has three workers hold them, one each, and they stay there while the front door serves them unnamed',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const world = await place(lab, 'apart', 'three')
      const apart = { tenant: 'worker-2', first: 'worker-1', second: 'worker-3' }
      expect(await world.holders()).toEqual(apart)
      for (const session of [world.first, world.second])
        expect(await roundOf(world, session, WORDS)).toContain('答了。')
      expect((await world.omne(['list-sessions'])).status).toBe(0)
      expect(await world.holders()).toEqual(apart)
    },
  )

  it(
    'answers 503 to a request that names a slot it does not have',
    { tags: ['slow'], timeout: 30_000 },
    async () => {
      const sent = await fetch(`${lab.origin}/api/session/v1/list-sessions`, {
        method: 'POST',
        headers: { [LAB_SLOT_HEADER]: '9' },
        body: '{}',
      })
      expect(sent.status).toBe(503)
    },
  )
})
