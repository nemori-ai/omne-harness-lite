import { describe, expect, it } from 'vitest'
import type { InProcessCall } from '@omne-harness/access-cordis-contract'
import {
  createServerEntry,
  type ForwardedAnswer,
  type ForwardedCall,
  type ServerEntryAccess,
  type UnitHoldAnswer,
  type UnitHoldInput,
} from '../src/index.ts'
import { accessSide, PROOF, TENANT } from './support/access-kit.ts'
import { baseConfig } from './support/entry.ts'

const NOTES = { name: 'notes', major: 1 } as const
const LOGIN = 'login-alice'

type Worker = ReturnType<typeof worker>

/** One worker process: its entry, the unit gate it answers with, and where it hands a call another worker holds. */
function worker(gate: UnitHoldAnswer, forward?: NonNullable<ServerEntryAccess['forward']>) {
  const asked: UnitHoldInput[] = []
  const side = accessSide(
    {
      unitHold: async input => {
        asked.push(input)
        return gate
      },
    },
    () => undefined,
  )
  const access = forward === undefined ? side.access : { ...side.access, forward }
  const entry = createServerEntry({ config: baseConfig(), access })
  return { side, entry, asked }
}

const reading = (over: Partial<InProcessCall> = {}): InProcessCall => ({
  protocol: NOTES,
  operation: 'read-note',
  body: { noteId: 'n-1' },
  login: LOGIN,
  tenant: TENANT,
  id: 'call-1',
  ...over,
})

/** Hands each call to the worker named, as the assembly's peers would, and records what crossed. */
function peers(workers: Readonly<Record<string, Worker>>) {
  const crossed: Readonly<{ owner: string; call: ForwardedCall }>[] = []
  const forward = async (owner: string, call: ForwardedCall): Promise<ForwardedAnswer> => {
    crossed.push({ owner, call: JSON.parse(JSON.stringify(call)) as ForwardedCall })
    const there = workers[owner]
    if (there === undefined) return { kind: 'lost' }
    return JSON.parse(JSON.stringify(await there.entry.callForwarded(call))) as ForwardedAnswer
  }
  return { crossed, forward }
}

describe('an operation done in process passes the unit gate a call from a client passes', () => {
  it('is asked with the path of the operation, the tenant it acts for, and the body as the contract read it', async () => {
    const here = worker({ kind: 'held' })
    expect(await here.entry.call(reading())).toEqual({
      kind: 'answered',
      outcome: 'succeeded',
      body: { noteId: 'n-1', title: 'first note' },
    })
    expect(here.asked.map(({ path, headers, body }) => ({ path, headers, body }))).toEqual([
      {
        path: '/api/notes/v1/read-note',
        headers: { 'omne-acting-tenant': TENANT },
        body: { noteId: 'n-1' },
      },
    ])
    expect(await here.asked[0]?.actsFor?.(TENANT)).toBe('yes')
  })

  it('asks the identity whether the login acts for another tenant the call names', async () => {
    const here = worker({ kind: 'held' })
    await here.entry.call(reading())
    here.side.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await here.asked[0]?.actsFor?.('tenant-other')).toBe('no')
    here.side.accessIdentity.actFor = { kind: 'throw' }
    expect(await here.asked[0]?.actsFor?.('tenant-other')).toBe('unknown')
  })

  it('refused by the gate answers denied and never reaches the handler', async () => {
    const here = worker({ kind: 'refused' })
    expect(await here.entry.call(reading())).toEqual({
      kind: 'answered',
      outcome: 'denied',
      body: undefined,
    })
    expect(here.side.notes.calls).toEqual([])
    expect(here.side.log.entries.every(entry => entry.left)).toBe(true)
  })

  it('whose holder cannot be told is not executed, and never reaches the handler', async () => {
    const here = worker({ kind: 'unavailable', diagnostic: 'storage-away' })
    expect(await here.entry.call(reading())).toEqual({
      kind: 'not-executed',
      reason: 'unavailable',
    })
    expect(here.side.notes.calls).toEqual([])
  })
})

describe('an operation done in process whose unit another worker holds', () => {
  it('is handed to that worker with its body as written and its login, and answers as it would here', async () => {
    const workers: Record<string, Worker> = {}
    const wire = peers(workers)
    const here = worker({ kind: 'elsewhere', owner: 'worker-2' }, wire.forward)
    workers['worker-2'] = worker({ kind: 'held' })
    expect(await here.entry.call(reading())).toEqual({
      kind: 'answered',
      outcome: 'succeeded',
      body: { noteId: 'n-1', title: 'first note' },
    })
    expect(here.side.notes.calls).toEqual([])
    expect(
      wire.crossed.map(({ owner, call }) => ({ owner, caller: call.caller, id: call.id })),
    ).toEqual([{ owner: 'worker-2', caller: { login: LOGIN }, id: 'call-1' }])
    const there = workers['worker-2']!
    const login = there.side.accessIdentity.logins.get(PROOF)!
    expect(there.side.notes.calls.map(each => each.call.principal)).toEqual([login])
    expect(here.side.log.entries.every(entry => entry.left)).toBe(true)
  })

  it('on a caller token is handed over with the token, and the worker that holds it identifies the token itself', async () => {
    const workers: Record<string, Worker> = {}
    const wire = peers(workers)
    const here = worker({ kind: 'elsewhere', owner: 'worker-2' }, wire.forward)
    workers['worker-2'] = worker({ kind: 'held' })
    const token = `token-${LOGIN}@${TENANT}`
    const told = await here.entry.callWithToken({
      protocol: NOTES,
      operation: 'read-note',
      body: { noteId: 'n-1' },
      token,
      tenant: TENANT,
      id: 'call-2',
    })
    expect(told).toMatchObject({ kind: 'answered', outcome: 'succeeded' })
    expect(wire.crossed[0]?.call.caller).toEqual({ token })
    expect(workers['worker-2']!.side.accessIdentity.calls.map(each => each.method)).toContain(
      'identifyToken',
    )
  })

  it('follows the worker the first one names, twice at most', async () => {
    const workers: Record<string, Worker> = {}
    const wire = peers(workers)
    const here = worker({ kind: 'elsewhere', owner: 'worker-2' }, wire.forward)
    workers['worker-2'] = worker({ kind: 'elsewhere', owner: 'worker-3' })
    workers['worker-3'] = worker({ kind: 'held' })
    expect(await here.entry.call(reading())).toMatchObject({
      kind: 'answered',
      outcome: 'succeeded',
    })
    expect(wire.crossed.map(each => each.owner)).toEqual(['worker-2', 'worker-3'])
    workers['worker-3'] = worker({ kind: 'elsewhere', owner: 'worker-4' })
    workers['worker-4'] = worker({ kind: 'held' })
    wire.crossed.length = 0
    expect(await here.entry.call(reading({ id: 'call-3' }))).toEqual({
      kind: 'not-executed',
      reason: 'unavailable',
    })
    expect(wire.crossed.map(each => each.owner)).toEqual(['worker-2', 'worker-3'])
    expect(workers['worker-4']!.side.notes.calls).toEqual([])
  })

  it('whose answer was lost on the way is unknown for a commit and unavailable for a read', async () => {
    const wire = peers({})
    const here = worker({ kind: 'elsewhere', owner: 'worker-9' }, wire.forward)
    expect(await here.entry.call(reading())).toEqual({
      kind: 'answered',
      outcome: 'basis-unavailable',
      body: undefined,
    })
    const saved = await here.entry.call(
      reading({ operation: 'save-note', body: { noteId: 'n-1', title: 't' }, id: 'call-4' }),
    )
    expect(saved).toEqual({ kind: 'answered', outcome: 'unknown', body: undefined })
  })

  it('without a way to hand it over is not executed', async () => {
    const here = worker({ kind: 'elsewhere', owner: 'worker-2' })
    expect(await here.entry.call(reading())).toEqual({
      kind: 'not-executed',
      reason: 'unavailable',
    })
    expect(here.side.notes.calls).toEqual([])
  })
})

describe('the gate of an operation done in process, at its edges', () => {
  it('takes the tenant an acting-tenant operation was signed for as acted for, without asking again; a login operation asks', async () => {
    const here = worker({ kind: 'held' })
    await here.entry.call(reading({ operation: 'save-note', body: { noteId: 'n-1', title: 't' } }))
    await here.entry.call(reading({ id: 'call-2' }))
    here.side.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    const [saving, read] = here.asked
    expect(await saving?.actsFor?.(TENANT)).toBe('yes')
    expect(await read?.actsFor?.(TENANT)).toBe('no')
  })

  it('gives no way to ask for an operation that needs no login', async () => {
    const here = worker({ kind: 'held' })
    expect(await here.entry.call(reading({ operation: 'ping', body: {} }))).toMatchObject({
      kind: 'answered',
      outcome: 'succeeded',
    })
    expect(here.asked.map(each => each.actsFor)).toEqual([undefined])
  })

  it('whose gate throws is not executed and never reaches the handler', async () => {
    const side = accessSide(
      { unitHold: () => Promise.reject(new Error('gate broke')) },
      () => undefined,
    )
    const entry = createServerEntry({ config: baseConfig(), access: side.access })
    expect(await entry.call(reading())).toEqual({ kind: 'not-executed', reason: 'unavailable' })
    expect(side.notes.calls).toEqual([])
  })

  it('refused on the worker it was handed to comes back as that worker answered', async () => {
    const workers: Record<string, Worker> = {}
    const wire = peers(workers)
    const here = worker({ kind: 'elsewhere', owner: 'worker-2' }, wire.forward)
    workers['worker-2'] = worker({ kind: 'refused' })
    expect(await here.entry.call(reading())).toEqual({
      kind: 'answered',
      outcome: 'denied',
      body: undefined,
    })
    expect(wire.crossed.map(each => each.owner)).toEqual(['worker-2'])
  })

  it('whose hand-over throws is lost, as one that never came back', async () => {
    const thrown = async (): Promise<ForwardedAnswer> => Promise.reject(new Error('port down'))
    const here = worker({ kind: 'elsewhere', owner: 'worker-2' }, thrown)
    expect(await here.entry.call(reading())).toEqual({
      kind: 'answered',
      outcome: 'basis-unavailable',
      body: undefined,
    })
  })
})

describe('an operation done in process before any gate', () => {
  it('naming an observation is not offered, and one nobody mounted is not mounted, without a tenant scope to ask', async () => {
    const here = worker({ kind: 'held' })
    expect(await here.entry.call(reading({ operation: 'watch-note' }))).toEqual({
      kind: 'not-executed',
      reason: 'not-offered',
    })
    expect(
      await here.entry.call(reading({ protocol: { name: 'nobody', major: 1 }, operation: 'x' })),
    ).toEqual({ kind: 'not-executed', reason: 'not-mounted' })
    expect(here.asked).toEqual([])
  })

  it('with a body the contract cannot read is rejected before the gate is asked', async () => {
    const here = worker({ kind: 'held' })
    const body = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('unreadable body')
        },
      },
    )
    expect(await here.entry.call(reading({ body }))).toMatchObject({
      kind: 'answered',
      outcome: 'protocol-rejected',
    })
    expect(here.asked).toEqual([])
  })
})
