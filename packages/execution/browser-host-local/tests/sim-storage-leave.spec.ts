/** @module-tag slow */
// Slow: starts the packaged host once and signs in on a simulated site.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryTenantIdentity, NO_SECRETS } from '@omne-harness/browser/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serveSim, SIM_CREDENTIALS, type Sim } from './support/sim/server.ts'
import { realWorld } from './support/real.ts'

let sim: Sim
beforeAll(async () => {
  sim = await serveSim()
})
afterAll(async () => {
  await sim.close()
})

describe('the site storage of a page the tab leaves', () => {
  it('is kept for the shared identity when the tab goes to another site before anything is exported', async () => {
    const kept = memoryTenantIdentity()
    const state = realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-leave-')))
    const world = await realWorld('run-sim-leave', state, undefined, NO_SECRETS, kept.keep)
    try {
      const site = sim.sites.s2
      const opened = await world.instance.open('a', {
        tab: null,
        destination: { url: `${site.origin}/login` },
        identity: 'tenant',
      })
      if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
      const tab = opened.value.tab
      const acted = await world.instance.act('a', {
        tab,
        steps: [
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Username' },
            value: { kind: 'text', text: SIM_CREDENTIALS.user },
          },
          {
            do: 'fill',
            on: { by: 'name', role: 'textbox', name: 'Password' },
            value: { kind: 'text', text: SIM_CREDENTIALS.password },
          },
          { do: 'click', on: { by: 'name', role: 'button', name: 'Sign in' } },
        ],
      })
      expect(acted.kind, JSON.stringify(acted)).toBe('done')
      const signed = await world.instance.act('a', {
        tab,
        steps: [{ do: 'wait', text: 'STATUS:signed-in' }],
      })
      expect(signed.kind, JSON.stringify(signed)).toBe('done')
      const left = await world.instance.open('a', { tab, destination: { url: sim.sites.s1.home } })
      expect(left.kind, JSON.stringify(left)).toBe('done')
      const driver = world.driver()
      if (driver === undefined) throw new Error('no driver')
      const origins = await driver.exportStorage('tenant')
      expect(origins.find(each => each.origin === site.origin)?.items).toHaveProperty('jwt')
    } finally {
      await world.instance.stop()
      rmSync(state, { recursive: true, force: true })
    }
  })
})
