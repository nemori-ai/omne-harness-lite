/** @module-tag slow */
// Slow: each case starts the packaged host twice over a state directory of its own.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserIdentity } from '@omne-harness/browser-contract'
import { memoryTenantIdentity, NO_SECRETS } from '@omne-harness/browser/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serveSim, SIM_CREDENTIALS, type Sim, type SimKind } from './support/sim/server.ts'
import { filesHolding, realWorld, type RealWorld } from './support/real.ts'

let sim: Sim
beforeAll(async () => {
  sim = await serveSim()
})
afterAll(async () => {
  await sim.close()
})

type Seen = Readonly<{ state: string; idb: string; session: string }>

async function readStatus(
  world: RealWorld,
  scope: string,
  url: string,
  identity: BrowserIdentity,
): Promise<Seen> {
  const opened = await world.instance.open(scope, {
    tab: null,
    destination: { url },
    identity,
  })
  if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
  let content = ''
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const read = await world.instance.read(scope, {
      tab: opened.value.tab,
      what: 'text',
      scope: null,
      cursor: null,
    })
    if (read.kind !== 'done') throw new Error(JSON.stringify(read))
    content = read.value.content
    const state = /STATUS:([\w-]+)/u.exec(content)?.[1]
    const idb = /IDB:(present|empty)/u.exec(content)?.[1]
    if (state !== undefined && state !== 'loading' && idb !== undefined) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return {
    state: /STATUS:([\w-]+)/u.exec(content)?.[1] ?? content,
    idb: /IDB:(present|empty)/u.exec(content)?.[1] ?? 'missing',
    session: /SESSION:(present|empty)/u.exec(content)?.[1] ?? 'missing',
  }
}

async function fillLogin(world: RealWorld, scope: string, tab: string) {
  const acted = await world.instance.act(scope, {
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
  if (acted.kind !== 'done') throw new Error(JSON.stringify(acted))
}

async function openPage(world: RealWorld, scope: string, url: string, identity: BrowserIdentity) {
  const opened = await world.instance.open(scope, {
    tab: null,
    destination: { url },
    identity,
  })
  if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
  return opened.value.tab
}

async function textOf(world: RealWorld, scope: string, tab: string): Promise<string> {
  const read = await world.instance.read(scope, {
    tab,
    what: 'text',
    scope: null,
    cursor: null,
  })
  if (read.kind !== 'done') throw new Error(JSON.stringify(read))
  return read.value.content
}

async function signIn(world: RealWorld, scope: string, kind: SimKind, identity: BrowserIdentity) {
  const site = sim.sites[kind]
  if (kind === 's4') {
    const tab = await openPage(
      world,
      scope,
      `${sim.idp.origin}/authorize?client_id=sim&redirect_uri=${encodeURIComponent(`${site.origin}/callback`)}&state=sim-state`,
      identity,
    )
    await fillLogin(world, scope, tab)
    await world.instance.act(scope, {
      tab,
      steps: [{ do: 'wait', text: 'STATUS:signed-in' }],
    })
    return
  }
  const tab = await openPage(world, scope, `${site.origin}/login`, identity)
  if (kind === 's6') {
    const qr = /QR:([0-9a-f]+)/u.exec(await textOf(world, scope, tab))?.[1]
    if (qr === undefined) throw new Error('no QR code')
    const phone = await openPage(world, scope, `${site.origin}/phone?code=${qr}`, identity)
    await world.instance.act(scope, {
      tab: phone,
      steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Confirm sign-in' } }],
    })
    await world.instance.act(scope, {
      tab,
      steps: [{ do: 'wait', text: 'STATUS:signed-in' }],
    })
    return
  }
  if (kind === 's7') {
    await world.instance.act(scope, {
      tab,
      steps: [
        {
          do: 'fill',
          on: { by: 'name', role: 'textbox', name: 'Phone' },
          value: { kind: 'text', text: '555-0100' },
        },
        { do: 'click', on: { by: 'name', role: 'button', name: 'Send code' } },
      ],
    })
    const debug = await openPage(world, scope, `${site.origin}/debug/sms`, identity)
    const code = /SMS:(\d+)/u.exec(await textOf(world, scope, debug))?.[1]
    if (code === undefined) throw new Error('no SMS code')
    await world.instance.act(scope, {
      tab,
      steps: [
        {
          do: 'fill',
          on: { by: 'name', role: 'textbox', name: 'Code' },
          value: { kind: 'text', text: code },
        },
        { do: 'click', on: { by: 'name', role: 'button', name: 'Verify' } },
      ],
    })
    await world.instance.act(scope, {
      tab,
      steps: [{ do: 'wait', text: 'STATUS:signed-in' }],
    })
    return
  }
  if (kind === 's5') {
    await world.instance.shot(scope, { tab, scope: null, longSide: 1280 })
    const access = await world.instance.act(scope, {
      tab,
      steps: [{ do: 'click', on: { by: 'point', x: 20, y: 20 } }],
    })
    expect(access).toMatchObject({ value: { outcomes: [{ kind: 'done' }] } })
    await world.instance.act(scope, {
      tab,
      steps: [{ do: 'wait', text: 'ACCESS:granted' }],
    })
    await fillLogin(world, scope, tab)
    await world.instance.act(scope, {
      tab,
      steps: [{ do: 'wait', text: 'STATUS:signed-in' }],
    })
    return
  }
  await fillLogin(world, scope, tab)
  await world.instance.act(scope, {
    tab,
    steps: [{ do: 'wait', text: 'STATUS:signed-in' }],
  })
  if (kind === 's8') expect(await textOf(world, scope, tab)).toContain('SESSION:present')
}

/** What each strategy shows after the browser stopped and started again, by identity. */
const AFTER_RESTART: Readonly<Record<SimKind, Readonly<{ tenant: string; session: string }>>> = {
  s1: { tenant: 'signed-in', session: 'signed-out' },
  s2: { tenant: 'signed-in', session: 'signed-out' },
  s3: { tenant: 'signed-in', session: 'signed-out' },
  s4: { tenant: 'signed-in', session: 'signed-out' },
  s5: { tenant: 'signed-in', session: 'signed-out' },
  s6: { tenant: 'signed-in', session: 'signed-out' },
  s7: { tenant: 'signed-in', session: 'signed-out' },
  s8: { tenant: 'signed-in', session: 'signed-out' },
}

const KINDS: readonly SimKind[] = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']

describe.each(KINDS)('simulated site %s', kind => {
  it('keeps the sign-in of the shared identity over a restart and forgets the session one', async () => {
    const kept = memoryTenantIdentity()
    const state = realpathSync(mkdtempSync(join(tmpdir(), `omne-browser-sim-${kind}-`)))
    try {
      const first = await realWorld(`run-sim-${kind}`, state, undefined, NO_SECRETS, kept.keep)
      try {
        await signIn(first, 'a', kind, 'tenant')
        await signIn(first, 'b', kind, 'session')
        const before = await readStatus(first, 'c', sim.sites[kind].home, 'tenant')
        expect(before).toMatchObject({ state: 'signed-in', idb: 'present' })
        const driver = first.driver()
        if (driver === undefined) throw new Error('no driver')
        const secrets = [
          ...(await driver.export('tenant')).map(cookie => cookie.value),
          ...(await driver.exportStorage('tenant')).flatMap(origin => Object.values(origin.items)),
        ].filter(value => value.length >= 8)
        expect(secrets.length).toBeGreaterThan(0)
        await first.instance.stop()
        for (const secret of secrets) expect(filesHolding(state, secret)).toEqual([])
      } finally {
        await first.instance.stop()
      }
      for (const secret of [SIM_CREDENTIALS.password, 'sim-user', 'jwt', 'deviceId']) {
        expect(filesHolding(state, secret)).toEqual([])
      }
      expect(kept.entries.size + kept.storage.size).toBeGreaterThan(0)
      if (kind === 's2' || kind === 's3') expect(kept.storage.size).toBeGreaterThan(0)
      const second = await realWorld(`run-sim-${kind}`, state, undefined, NO_SECRETS, kept.keep)
      try {
        const tenant = await readStatus(second, 'd', sim.sites[kind].home, 'tenant')
        const session = await readStatus(second, 'b', sim.sites[kind].home, 'session')
        expect({
          tenant: tenant.state,
          session: session.state,
          tenantIdb: tenant.idb,
          sessionIdb: session.idb,
          tenantSession: tenant.session,
        }).toEqual({
          tenant: AFTER_RESTART[kind].tenant,
          session: AFTER_RESTART[kind].session,
          tenantIdb: 'empty',
          sessionIdb: 'empty',
          tenantSession: 'empty',
        })
      } finally {
        await second.instance.stop()
      }
      for (const secret of [SIM_CREDENTIALS.password, 'sim-user', 'jwt', 'deviceId']) {
        expect(filesHolding(state, secret)).toEqual([])
      }
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
})
