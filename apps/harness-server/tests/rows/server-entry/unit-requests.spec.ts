// A worker asks its unit gate before it serves a routed request, and when the daemon names a unit to claim.
import { describe, expect, it } from 'vitest'
import type { RouteDeclaration } from '../../../src/route-request.ts'
import type { Declarations } from '../../../src/rows/server-entry/daemon-routes.ts'
import { adoptWhenAsked, holdForRequest } from '../../../src/rows/server-entry/unit-requests.ts'
import type { UnitGate, UnitHold } from '../../../src/unit-gate.ts'

const TENANT =
  '{"organization":"org_1agv4vfym4e07zx6k6nt7md0nr","account":"acc_znvan1y6t8hz4rr91pmkan1cx4"}'
const HEADERS: Readonly<Record<string, string | undefined>> = { 'omne-acting-tenant': TENANT }
const SEND: RouteDeclaration = { address: 'session/v1/send-input', field: 'session' }
const declared: Declarations = {
  at: address => (address === SEND.address ? SEND : undefined),
}
const elsewhere: UnitHold = { kind: 'elsewhere', owner: 'worker-2' }

function gateAnswering(answer: UnitHold) {
  const asked: unknown[] = []
  const gate: UnitGate = {
    hold: unit => {
      asked.push(unit)
      return Promise.resolve(answer)
    },
  }
  return { gate, asked }
}

describe('the unit a routed request must be held under', () => {
  const request = (path: string, body: unknown, headers = HEADERS) => ({ path, headers, body })

  it('is asked of the gate by the tenant and session the request names, and the gate answers', async () => {
    const { gate, asked } = gateAnswering(elsewhere)
    const hold = holdForRequest(
      () => gate,
      () => declared,
    )
    expect(await hold(request('/api/session/v1/send-input?x=1', { session: 's-1' }))).toEqual(
      elsewhere,
    )
    expect(asked).toEqual([{ tenant: TENANT, session: 's-1' }])
  })

  it('passes without asking the gate when the request names no unit', async () => {
    const { gate, asked } = gateAnswering(elsewhere)
    const hold = holdForRequest(
      () => gate,
      () => declared,
    )
    const held = { kind: 'held' }
    expect(await hold(request('/not-an-address', { session: 's-1' }))).toEqual(held)
    expect(await hold(request('/api/session/v1/list-sessions', { session: 's-1' }))).toEqual(held)
    expect(await hold(request('/api/session/v1/send-input', { other: 's-1' }))).toEqual(held)
    expect(await hold(request('/api/session/v1/send-input', { session: 's-1' }, {}))).toEqual(held)
    expect(asked).toEqual([])
  })

  it('passes in a process that has no gate, and reads the gate and the declarations at each request', async () => {
    let gate: UnitGate | undefined
    let declarations: Declarations = { at: () => undefined }
    const hold = holdForRequest(
      () => gate,
      () => declarations,
    )
    const send = request('/api/session/v1/send-input', { session: 's-1' })
    expect(await hold(send)).toEqual({ kind: 'held' })
    gate = gateAnswering(elsewhere).gate
    expect(await hold(send)).toEqual({ kind: 'held' })
    declarations = declared
    expect(await hold(send)).toEqual(elsewhere)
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
