// A worker asks its unit gate before it serves a routed request, and when the daemon names a unit to claim.
import { encodeTenantText, readTenantText } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import {
  pauseHeaderOf,
  UNIT_PAUSED_HEADER,
  type RouteDeclaration,
} from '../../../src/route-request.ts'
import type { Declarations } from '../../../src/rows/server-entry/daemon-routes.ts'
import { adoptWhenAsked, holdForRequest } from '../../../src/rows/server-entry/unit-requests.ts'
import { UnitActivity } from '../../../src/unit-activity.ts'
import { unitNow } from '../../../src/unit-context.ts'
import type { EndPausedRun, TenantGate, UnitGate, UnitHold } from '../../../src/unit-gate.ts'

const TENANT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const HEADERS: Readonly<Record<string, string | undefined>> = { 'omne-acting-tenant': TENANT }
const SEND: RouteDeclaration = { address: 'session/v1/send-input', field: 'session', commits: true }
const declared: Declarations = {
  at: address => (address === SEND.address ? SEND : undefined),
  starts: address => address === 'session/v1/open',
}
const elsewhere: UnitHold = { kind: 'elsewhere', owner: 'worker-2' }

const STAYS = async (): Promise<boolean> => false

function gateAnswering(answer: UnitHold) {
  const asked: unknown[] = []
  const gate: UnitGate = {
    hold: unit => {
      asked.push(unit)
      return Promise.resolve(answer)
    },
    leaveNow: STAYS,
  }
  return { gate, asked }
}

describe('the unit a routed request must be held under', () => {
  const request = (path: string, body: unknown, headers = HEADERS) => ({ path, headers, body })

  it('is asked of the gate by the tenant and session the request names, and the gate answers', async () => {
    const { gate, asked } = gateAnswering(elsewhere)
    const hold = holdForRequest(
      { unit: () => gate, tenant: () => async () => ({ kind: 'held' }) },
      () => declared,
    )
    expect(await hold(request('/api/session/v1/send-input?x=1', { session: 's-1' }))).toEqual(
      elsewhere,
    )
    expect(asked).toEqual([{ tenant: TENANT, session: 's-1' }])
  })

  it('refuses a call whose login may not act for the tenant it names before any gate is asked', async () => {
    const unit = gateAnswering({ kind: 'held' })
    const stood: string[] = []
    const tenant: TenantGate = async named => {
      stood.push(named)
      return { kind: 'held' }
    }
    const hold = holdForRequest({ unit: () => unit.gate, tenant: () => tenant }, () => declared)
    const acting = (answer: 'yes' | 'no' | 'unknown') => {
      const named: string[] = []
      const actsFor = async (asked: string) => {
        named.push(asked)
        return answer
      }
      return { actsFor, named }
    }
    const no = acting('no')
    const send = {
      ...request('/api/session/v1/send-input', { session: 's-1' }),
      actsFor: no.actsFor,
    }
    expect(await hold(send)).toEqual({ kind: 'refused' })
    const list = { ...request('/api/session/v1/list-sessions', {}), actsFor: no.actsFor }
    expect(await hold(list)).toEqual({ kind: 'refused' })
    expect([no.named, unit.asked, stood]).toEqual([[TENANT, TENANT], [], []])
    const unknown = acting('unknown')
    expect(await hold({ ...send, actsFor: unknown.actsFor })).toEqual({
      kind: 'unavailable',
      diagnostic: 'acting_unknown',
    })
    const yes = acting('yes')
    expect(await hold({ ...list, actsFor: yes.actsFor })).toEqual({ kind: 'held' })
    expect(stood).toEqual([TENANT])
  })

  it('refuses every tenant but the one its login acts for, whatever it is named, before any gate is asked (W3-6)', async () => {
    const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'
    let seed = 0x2333
    const next = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) | 0
      return (seed >>> 8) % ALPHABET.length
    }
    const id = (prefix: string) =>
      prefix + Array.from({ length: 26 }, () => ALPHABET[next()]).join('')
    const mine = encodeTenantText(readTenantText(TENANT)!)
    const unit = gateAnswering({ kind: 'held' })
    const stood: string[] = []
    const tenantGate: TenantGate = async named => {
      stood.push(named)
      return { kind: 'held' }
    }
    const hold = holdForRequest({ unit: () => unit.gate, tenant: () => tenantGate }, () => declared)
    const actsFor = async (named: string) => (named === mine ? 'yes' : 'no') as 'yes' | 'no'
    const seen = new Set<string>()
    for (let draw = 0; draw < 300; draw += 1) {
      const other = JSON.stringify({ organization: id('org_'), account: id('acc_') })
      seen.add(other)
      const headers = { 'omne-acting-tenant': other }
      const session = { session: `s-${String(next())}` }
      expect(
        await hold({ ...request('/api/session/v1/send-input', session, headers), actsFor }),
      ).toEqual({ kind: 'refused' })
      expect(
        await hold({ ...request('/api/session/v1/list-sessions', {}, headers), actsFor }),
      ).toEqual({ kind: 'refused' })
    }
    expect([unit.asked, stood]).toEqual([[], []])
    expect(await hold({ ...request('/api/session/v1/list-sessions', {}), actsFor })).toEqual({
      kind: 'held',
    })
    expect(stood).toEqual([mine])
    console.info(`W3-6 tenants: ${String(seen.size)} distinct`)
  })

  it('passes without asking the gate when the request names no unit', async () => {
    const { gate, asked } = gateAnswering(elsewhere)
    const hold = holdForRequest(
      { unit: () => gate, tenant: () => async () => ({ kind: 'held' }) },
      () => declared,
    )
    const held = { kind: 'held' }
    expect(await hold(request('/not-an-address', { session: 's-1' }))).toEqual(held)
    expect(await hold(request('/api/session/v1/list-sessions', { session: 's-1' }))).toEqual(held)
    expect(await hold(request('/api/session/v1/send-input', { other: 's-1' }))).toEqual(held)
    expect(await hold(request('/api/session/v1/send-input', { session: 's-1' }, {}))).toEqual(held)
    expect(asked).toEqual([])
  })

  it('answers unit_gate_unavailable while the gate row is not up yet, and reads the gate and declarations at each request', async () => {
    let gate: UnitGate | undefined
    let declarations: Declarations = declared
    const hold = holdForRequest({ unit: () => gate, tenant: () => undefined }, () => declarations)
    const send = request('/api/session/v1/send-input', { session: 's-1' })
    expect(await hold(send)).toEqual({ kind: 'unavailable', diagnostic: 'unit_gate_unavailable' })
    gate = gateAnswering(elsewhere).gate
    declarations = { at: () => undefined, starts: () => false }
    expect(await hold(send)).toEqual({ kind: 'unavailable', diagnostic: 'unit_gate_unavailable' })
    declarations = declared
    expect(await hold(send)).toEqual(elsewhere)
  })
})

describe('what a worker notes of the units it serves, for the daemon to hear at the next beat', () => {
  const send = { path: '/api/session/v1/send-input', headers: HEADERS, body: { session: 's-1' } }
  const KEY = `${TENANT}/s-1`

  it('a request of a unit this worker holds is noted; one it does not hold, or that names no unit, is not', async () => {
    const activity = new UnitActivity(() => undefined)
    let answer: UnitHold = { kind: 'held' }
    const gate: UnitGate = { hold: async () => answer, leaveNow: STAYS }
    const hold = holdForRequest(
      { unit: () => gate, tenant: () => undefined },
      () => declared,
      activity,
    )
    await hold(send)
    expect(activity.beat()).toEqual({ working: [KEY], running: [] })
    activity.beat()
    for (const other of [elsewhere, { kind: 'unavailable', diagnostic: 'away' }] as const) {
      answer = other
      await hold(send)
    }
    await hold({ ...send, body: { other: 's-1' } })
    expect(activity.beat()).toEqual({ working: [], running: [] })
  })

  it('a request of a unit this worker holds is handled as work of that unit, and only for as long as it is handled', async () => {
    const gate: UnitGate = { hold: async () => ({ kind: 'held' }), leaveNow: STAYS }
    const hold = holdForRequest({ unit: () => gate, tenant: () => undefined }, () => declared)
    const answer = await hold(send)
    if (answer.kind !== 'held' || !('within' in answer)) throw new Error('no surrounding')
    expect(answer.unit).toBe(KEY)
    const traced: unknown[] = [unitNow()]
    const handled = await answer.within(async () => {
      traced.push(unitNow())
      await new Promise(resolve => setTimeout(resolve, 1))
      traced.push(unitNow())
      return 'answered'
    })
    traced.push(unitNow())
    expect([handled, traced]).toEqual(['answered', [undefined, KEY, KEY, undefined]])
  })

  it('a unit the daemon names is noted, and is claimed as work of that unit', async () => {
    const activity = new UnitActivity(() => undefined)
    const traced: unknown[] = []
    const gate: UnitGate = {
      hold: async () => {
        traced.push(unitNow())
        await new Promise(resolve => setTimeout(resolve, 1))
        traced.push(unitNow())
        return { kind: 'held' }
      },
      leaveNow: STAYS,
    }
    await adoptWhenAsked(() => gate, activity)({ adopt: KEY }, () => undefined)
    expect(traced).toEqual([KEY, KEY])
    expect([unitNow(), activity.beat()]).toEqual([undefined, { working: [KEY], running: [] }])
    await adoptWhenAsked(() => gate, activity)({ adopt: 'no unit' }, () => undefined)
    activity.beat()
    expect(activity.beat()).toEqual({ working: [], running: [] })
  })

  it('a unit the daemon names that another process holds, or that cannot be told, is not noted', async () => {
    const activity = new UnitActivity(() => undefined)
    for (const answer of [elsewhere, { kind: 'unavailable', diagnostic: 'away' }] as const)
      await adoptWhenAsked(() => gateAnswering(answer).gate, activity)(
        { adopt: KEY },
        () => undefined,
      )
    expect(activity.beat()).toEqual({ working: [], running: [] })
  })
})

describe('a unit the daemon hands on paused, or with a Run open', () => {
  const KEY = `${TENANT}/s-1`
  const PAUSE = { interruptions: 3, traced: null }
  /** A gate whose hold is seen in order with the readying and the start of the end of a paused Run. */
  function ordered() {
    const steps: string[] = []
    const gate: UnitGate = {
      hold: async () => {
        steps.push('hold')
        await new Promise(resolve => setTimeout(resolve, 1))
        steps.push('held')
        return { kind: 'held' }
      },
      leaveNow: STAYS,
    }
    const end: EndPausedRun = async (unit, pause) => {
      steps.push(`ready ${unit.session} ${String(pause.interruptions)}`)
      return async () => {
        steps.push(`end ${String(unitNow())}`)
        return { kind: 'ended' }
      }
    }
    return { steps, gate, end }
  }

  it('readies the end before it holds the unit, and starts it as soon as it holds it, as work of that unit', async () => {
    const { steps, gate, end } = ordered()
    const opened: unknown[] = []
    await adoptWhenAsked(
      () => gate,
      new UnitActivity(() => undefined),
      () => end,
      () => async unit => {
        opened.push(unit)
        return true
      },
    )({ adopt: KEY, pause: PAUSE }, () => undefined)
    expect(steps).toEqual(['ready s-1 3', 'hold', 'held', `end ${KEY}`])
    expect(opened).toEqual([])
  })

  it('ends a paused Run before it serves a request that says the unit is paused', async () => {
    const { steps, gate, end } = ordered()
    const hold = holdForRequest(
      { unit: () => gate, tenant: () => undefined, pause: () => end },
      () => declared,
    )
    const header = { ...HEADERS, [UNIT_PAUSED_HEADER]: pauseHeaderOf(PAUSE) }
    const answer = await hold({
      path: '/api/session/v1/send-input',
      headers: header,
      body: { session: 's-1' },
    })
    expect(answer.kind).toBe('held')
    expect(steps).toEqual(['ready s-1 3', 'hold', 'held', `end ${KEY}`])
  })

  it('says a unit it took up with a Run open is at work on until the Run ends, and one with none is not', async () => {
    for (const [open, working] of [
      [true, [KEY]],
      [false, []],
    ] as const) {
      const activity = new UnitActivity(() => undefined)
      const { gate } = ordered()
      await adoptWhenAsked(
        () => gate,
        activity,
        () => undefined,
        () => async () => open,
      )({ adopt: KEY }, () => undefined)
      activity.beat()
      activity.beat()
      expect(activity.beat()).toEqual({ working, running: working })
    }
  })
})

describe('a call of a tenant that names no session', () => {
  const OTHER =
    '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_1agv4vfym4e07zx6k6nt7md0nr"}'
  const READ = '/api/settings/v1/read'
  const request = (
    path: string,
    body: unknown,
    headers: Readonly<Record<string, string | undefined>> = HEADERS,
  ) => ({ path, headers, body })

  function tenantGate(answer: UnitHold) {
    const asked: unknown[] = []
    const gate: TenantGate = (tenant, ownerGone) => {
      asked.push([tenant, ownerGone])
      return Promise.resolve(answer)
    }
    return { gate, asked }
  }
  const holding = (tenant: TenantGate | undefined, unit?: UnitGate, activity?: UnitActivity) =>
    holdForRequest({ unit: () => unit, tenant: () => tenant }, () => declared, activity)

  it('is asked of the gate of the tenant it names, in its body or else as the one acted for, and the gate answers', async () => {
    const answers = [
      elsewhere,
      { kind: 'unavailable', diagnostic: 'away' },
      { kind: 'held' },
    ] as const
    for (const answer of answers) {
      const { gate, asked } = tenantGate(answer)
      const hold = holding(gate)
      expect(await hold(request(READ, {}))).toEqual(answer)
      expect(await hold(request(READ, { tenant: readTenantText(OTHER) }))).toEqual(answer)
      expect(
        await hold(request('/api/session/v1/list-sessions?x=1', { tenant: OTHER }, {})),
      ).toEqual(answer)
      expect(asked).toEqual([
        [TENANT, false],
        [OTHER, false],
        [OTHER, false],
      ])
    }
  })

  it('says that the owner of the tenant is gone only when the request carries that word of the daemon', async () => {
    const { gate, asked } = tenantGate({ kind: 'held' })
    await holding(gate)(request(READ, {}, { ...HEADERS, 'x-omne-unit-owner-gone': '1' }))
    expect(asked).toEqual([[TENANT, true]])
  })

  it('is not the work of a unit: nothing is noted of it, and it is handled as it comes', async () => {
    const activity = new UnitActivity(() => undefined)
    const answer = await holding(
      tenantGate({ kind: 'held' }).gate,
      undefined,
      activity,
    )(request(READ, {}))
    expect(answer).toEqual({ kind: 'held' })
    expect('within' in answer).toBe(false)
    expect(activity.beat()).toEqual({ working: [], running: [] })
  })

  it('passes without asking when it starts a session, names no tenant or no address, and answers unavailable when the tenant gate is absent', async () => {
    const { gate, asked } = tenantGate(elsewhere)
    const hold = holding(gate)
    const held = { kind: 'held' }
    expect(await hold(request('/api/session/v1/open', {}))).toEqual(held)
    expect(await hold(request(READ, {}, {}))).toEqual(held)
    expect(await hold(request('/not-an-address', { tenant: OTHER }))).toEqual(held)
    expect(await holding(undefined)(request(READ, {}))).toEqual({
      kind: 'unavailable',
      diagnostic: 'unit_gate_unavailable',
    })
    expect(asked).toEqual([])
  })

  it('leaves a request that names a session to the gate of units', async () => {
    const tenants = tenantGate({ kind: 'unavailable', diagnostic: 'not asked' })
    const units = gateAnswering(elsewhere)
    const hold = holding(tenants.gate, units.gate)
    expect(await hold(request('/api/session/v1/send-input', { session: 's-1' }))).toEqual(elsewhere)
    expect(tenants.asked).toEqual([])
    expect(units.asked).toEqual([{ tenant: TENANT, session: 's-1' }])
  })
})

describe('a unit the daemon names for this worker to claim', () => {
  const told = async (gate: UnitGate | undefined, asking: unknown): Promise<unknown[]> => {
    const lines: unknown[] = []
    await adoptWhenAsked(() => gate)(asking, line => void lines.push(line))
    return lines
  }

  it('is held through the gate, and nothing is said when this worker holds it', async () => {
    const { gate, asked } = gateAnswering({ kind: 'held' })
    expect(await told(gate, { adopt: `${TENANT}/s-1` })).toEqual([])
    expect(asked).toEqual([{ tenant: TENANT, session: 's-1' }])
  })

  it('is reported with its owner when another process holds it', async () => {
    const { gate } = gateAnswering(elsewhere)
    expect(await told(gate, { adopt: `${TENANT}/s-1` })).toEqual([
      { kind: 'unit', owner: 'worker-2' },
    ])
  })

  it('says nothing when the storage cannot answer, when there is no gate, or when no unit is named', async () => {
    const away = gateAnswering({ kind: 'unavailable', diagnostic: 'storage_service_gone' })
    expect(await told(away.gate, { adopt: `${TENANT}/s-1` })).toEqual([])
    expect(await told(undefined, { adopt: `${TENANT}/s-1` })).toEqual([])
    const { gate, asked } = gateAnswering(elsewhere)
    expect(await told(gate, { adopt: 'no-unit' })).toEqual([])
    expect(await told(gate, { other: `${TENANT}/s-1` })).toEqual([])
    expect(await told(gate, null)).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('a unit the daemon asks a worker to let go of', () => {
  const KEY = `${TENANT}/s-1`
  const ask = async (gate: UnitGate | undefined, asking: unknown) => {
    const told: unknown[] = []
    const activity = new UnitActivity(() => undefined)
    await adoptWhenAsked(() => gate, activity)(asking, line => void told.push(line))
    return { told, beat: activity.beat() }
  }

  it('is asked of the gate by its tenant and session, and the answer is told; it is not work here', async () => {
    for (const gone of [true, false]) {
      const asked: unknown[] = []
      const gate: UnitGate = {
        hold: () => Promise.reject(new Error('nothing is claimed')),
        leaveNow: async unit => (asked.push(unit), gone),
      }
      expect(await ask(gate, { leave: KEY })).toEqual({
        told: [{ kind: 'unit', gone }],
        beat: { working: [], running: [] },
      })
      expect(asked).toEqual([{ tenant: TENANT, session: 's-1' }])
    }
  })

  it('stays when the gate is not up yet', async () => {
    expect((await ask(undefined, { leave: KEY })).told).toEqual([{ kind: 'unit', gone: false }])
  })

  it('that cannot be read is asked of nobody and answered nothing', async () => {
    const gate: UnitGate = {
      hold: () => Promise.reject(new Error('nothing is claimed')),
      leaveNow: () => Promise.reject(new Error('nothing is asked')),
    }
    expect((await ask(gate, { leave: 'no unit' })).told).toEqual([])
  })
})
