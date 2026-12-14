// @module-tag slow
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  startLabDaemon,
  underBoth,
  until,
  type LabDaemon,
  type Placed,
} from '../../support/lab-placement.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { CLOCK_FILES, openClientPluginWatch } from './c-support.ts'

const SCRIPT = { steps: [{ when: { has: ['noop'] }, say: 'ok' }] }

async function publishClientMemberPlugin(world: Placed): Promise<unknown> {
  const tenant = tenantOf(world.tenant)
  const watch = await openClientPluginWatch(world, 'desk-c5')
  try {
    const published = await uploadPlugin(world.clients().assets, tenant, 'clock', CLOCK_FILES)
    expect(published.outcome, JSON.stringify(published)).toBe('succeeded')
    let version = ''
    await until(async () => {
      const wanted = await watch.wanted()
      const found = wanted.find(item => item.name === 'clock')
      if (found === undefined) return false
      version = found.version
      return watch.changes() > 0
    }, 'observe-wanted to deliver clock to the client')
    await watch.reportLoaded([{ name: 'clock', version, state: 'loaded', reason: null }])
    const shown = await world.omne(['asset', 'show', 'plugin:clock'])
    expect(shown.status, shown.stderr).toBe(0)
    const inUse = shown.stdout.split('\n').find(line => line.startsWith('In use:'))
    const described = await world.clients().assets['describe-asset']({
      tenant,
      category: 'plugin',
      name: 'clock',
    })
    if (described.outcome !== 'succeeded') throw new Error(JSON.stringify(described))
    return {
      inUse,
      standing: described.body.standing,
      places: described.body.effect?.places,
      wantedNames: (await watch.wanted()).map(item => item.name),
    }
  } finally {
    await watch.close()
  }
}

describe('plugin-client-members across worker placements (C5, #2289)', () => {
  let lab: LabDaemon
  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'lab-c-plugin-client', script: SCRIPT })
  }, 240_000)
  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it(
    'plugin-client-members: answers In use: yes and delivers the client page to observe-wanted when units are apart',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await underBoth(lab, 'plugin-client-members', publishClientMemberPlugin)
      expect(seen.together).toMatchObject({
        inUse: 'In use: yes',
        standing: { kind: 'selected' },
        wantedNames: ['clock'],
        places: [
          expect.objectContaining({
            point: 'shell.pages',
            key: 'clock',
            side: 'client',
            standing: 'in effect',
          }),
        ],
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )
})
