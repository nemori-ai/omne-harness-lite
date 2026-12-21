/** @module-tag slow */
// Slow: each case starts the packaged host twice over a state directory of its own.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserIdentity } from '@omne-harness/execution-environment-contract'
import { memoryTenantIdentity, NO_SECRETS } from '@omne-harness/browser/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serveSim, SIM_CREDENTIALS, type Sim, type SimKind } from './support/sim/server.ts'
import { realWorld, type RealWorld } from './support/real.ts'

let sim: Sim
beforeAll(async () => {
  sim = await serveSim()
})
afterAll(async () => {
  await sim.close()
})

async function status(world: RealWorld, scope: string, kind: SimKind, identity: BrowserIdentity) {
  const opened = await world.instance.open(scope, {
    tab: null,
    destination: { url: sim.sites[kind].home },
    identity,
  })
  if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
  const read = await world.instance.read(scope, {
    tab: opened.value.tab,
    what: 'text',
    scope: null,
    cursor: null,
  })
  if (read.kind !== 'done') throw new Error(JSON.stringify(read))
  return /STATUS:([\w-]+)/u.exec(read.value.content)?.[1] ?? read.value.content
}

async function signIn(world: RealWorld, scope: string, kind: SimKind, identity: BrowserIdentity) {
  const opened = await world.instance.open(scope, {
    tab: null,
    destination: { url: `${sim.sites[kind].origin}/login` },
    identity,
  })
  if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
  const acted = await world.instance.act(scope, {
    tab: opened.value.tab,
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
      { do: 'wait', text: 'STATUS:signed-in' },
    ],
  })
  if (acted.kind !== 'done') throw new Error(JSON.stringify(acted))
}

/** What each strategy shows after the browser stopped and started again, by identity. */
const AFTER_RESTART: Readonly<
  Partial<Record<SimKind, Readonly<{ tenant: string; session: string }>>>
> = {
  s1: { tenant: 'signed-in', session: 'signed-out' },
}

describe.each(Object.keys(AFTER_RESTART) as SimKind[])('simulated site %s', kind => {
  it('keeps the sign-in of the shared identity over a restart and forgets the session one', async () => {
    const kept = memoryTenantIdentity()
    const state = realpathSync(mkdtempSync(join(tmpdir(), `omne-browser-sim-${kind}-`)))
    try {
      const first = await realWorld(`run-sim-${kind}`, state, undefined, NO_SECRETS, kept.keep)
      try {
        await signIn(first, 'a', kind, 'tenant')
        await signIn(first, 'b', kind, 'session')
        expect(await status(first, 'c', kind, 'tenant')).toBe('signed-in')
      } finally {
        await first.instance.stop()
      }
      const second = await realWorld(`run-sim-${kind}`, state, undefined, NO_SECRETS, kept.keep)
      try {
        expect({
          tenant: await status(second, 'd', kind, 'tenant'),
          session: await status(second, 'b', kind, 'session'),
        }).toEqual(AFTER_RESTART[kind])
      } finally {
        await second.instance.stop()
      }
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
})
