import { describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { canonicalDigest } from '@omne-harness/tool'
import { createLocalInvocationSource } from '@omne-harness/tool-host-local'
import {
  forwardingConsumer,
  nextSourceRevision,
  sourceDomain,
} from '../src/invocation-forwarding.ts'
import { decodeToolOperationId, encodeToolInvocationRef } from '@omne-harness/tool-contract'
import { localArgumentLimits } from '../src/ledger-guards.ts'
import { READ_A, forwardingFixture, ok } from './forwarding-values.ts'

describe('trusted forwarding association', () => {
  it('requires actual consumed start, then accepts before recordStart has arrived', async () => {
    const f = await forwardingFixture({ consumed: false })
    const input = { ...f.parent, intent: f.intent, target: f.target }
    expect(await f.source.forwarding.resolve(input)).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'unavailable' },
    })
    expect(ok(await f.consume()).kind).toBe('not-started')
    const started = await forwardingFixture()
    const answer = await started.source.forwarding.resolve({
      ...started.parent,
      intent: started.intent,
      target: started.target,
    })
    expect(answer.kind).toBe('bound')
    if (answer.kind !== 'bound') throw new Error('expected bound')
    expect(answer.request.invocation).toEqual(started.parent.request.invocation)
    expect(answer.request.consumer).toEqual({
      owner: '@omne-harness/tool-host-local/tools-forwarding',
      work: started.parent.call,
      position: 'execute',
      purpose: 'tools-target',
    })
    expect(answer.call).not.toBe(f.parent.call)
    expect(f.call.execution).toBeNull()
  })
  it('recalls one original target across concurrent retries, lost reply and rebuilt source', async () => {
    const f = await forwardingFixture()
    f.arm('lost')
    const lost = await f.source.forwarding.resolve({
      ...f.parent,
      intent: f.intent,
      target: f.target,
    })
    expect(lost.kind).toBe('issuance-unknown')
    const rebuilt = createLocalInvocationSource(f.input)
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        rebuilt.forwarding.resolve({
          ...f.parent,
          intent: f.intent,
          target: { ...f.target, settings: { ...f.target.settings, revision: 'latest' } },
        }),
      ),
    )
    for (const result of results) {
      expect(result).toMatchObject({ kind: 'bound', recovered: true })
      if (result.kind === 'bound' && lost.kind === 'issuance-unknown') {
        expect(result.call).toBe(lost.call)
        expect(result.admission).toBe(lost.admission)
        expect(result.request.settings).toEqual(f.target.settings)
        expect(
          await rebuilt.guard.verify({
            ...f.parent,
            call: result.call,
            operation: result.admission,
            request: result.request,
          }),
        ).toEqual({ kind: 'trusted' })
        expect(
          ok(
            await rebuilt.recoverBinding({
              tenant: f.parent.tenant,
              call: result.call,
              admission: result.admission,
              request: result.request,
            }),
          ).principal,
        ).toBe('alice')
      }
    }
  })
  it('rejects altered parent proof, different subject, target ceiling and current revocation', async () => {
    const f = await forwardingFixture()
    const valid = { ...f.parent, intent: f.intent, target: f.target }
    expect(
      await f.source.forwarding.resolve({
        ...valid,
        request: {
          ...f.parent.request,
          settings: { ...f.parent.request.settings, revision: 'forged' },
        },
      }),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'denied' } })
    expect(await f.source.forwarding.resolve({ ...valid, principal: 'mallory' })).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'denied' },
    })
    expect(
      await f.source.forwarding.resolve({
        ...valid,
        target: { ...f.target, scope: { ...f.target.scope, key: 'broader' } },
      }),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'denied' } })
    expect(
      await f.source.forwarding.resolve({ ...valid, intent: { ...f.intent, name: 'other' } }),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'denied' } })
    // A target works where its parent was pinned: it cannot name a directory its parent has not.
    expect(
      await f.source.forwarding.resolve({
        ...valid,
        target: { ...f.target, directory: { path: '/srv/elsewhere', roots: [] } },
      }),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'denied' } })
    expect((await f.source.forwarding.resolve(valid)).kind).toBe('bound')
    expect(
      await f.source.forwarding.resolve({ ...valid, intent: { ...f.intent, name: 'different' } }),
    ).toMatchObject({ kind: 'rejected', failure: { kind: 'conflict' } })
    f.revoke()
    expect(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })).toMatchObject(
      { failure: { kind: 'denied' } },
    )
  })
  it('does not create a slot during lookup and keeps unresolved after an unconfirmed write', async () => {
    const f = await forwardingFixture()
    const slot = sourceDomain(f.parent.tenant, forwardingConsumer(f.parent.call))
    const before = await f.memory.read(slot)
    expect(ok(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference }))).toEqual({
      kind: 'unresolved',
      ended: true,
    })
    f.arm('unwritten')
    expect(
      (await f.source.forwarding.resolve({ ...f.parent, intent: f.intent, target: f.target })).kind,
    ).toBe('issuance-unknown')
    expect(ok(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference }))).toEqual({
      kind: 'unresolved',
      ended: true,
    })
    expect(canonicalDigest(await f.memory.read(slot))).toBe(canonicalDigest(before))
  })
  it('answers a slot write the store rejects as a definite failure, without another attempt', async () => {
    const f = await forwardingFixture()
    f.arm('rejected')
    expect(
      await f.source.forwarding.resolve({ ...f.parent, intent: f.intent, target: f.target }),
    ).toEqual({
      kind: 'rejected',
      failure: { kind: 'invalid', field: 'storage', reason: 'command_limit' },
    })
    expect(ok(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference }))).toEqual({
      kind: 'unresolved',
      ended: true,
    })
  })
})

it('reads a forwarded subject projection without granting current authority', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  const access = {
    tenant: f.parent.tenant,
    call: issued.call,
    admission: issued.admission,
    request: issued.request,
  }
  f.revoke()
  expect(await f.source.recoverBinding(access)).toEqual({ ok: { principal: 'alice' } })
  expect(
    await f.source.guard.verify({ ...access, principal: 'alice', operation: issued.admission }),
  ).toMatchObject({ kind: 'forged' })
  expect(await f.source.recoverBinding({ ...access, call: f.parent.call })).toMatchObject({
    failure: { kind: 'unavailable' },
  })
})

it('a forwarded child whose parent records were deleted is still verified by the binding stored when it was forwarded, for the same subject only', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  const access = {
    tenant: f.parent.tenant,
    call: issued.call,
    admission: issued.admission,
    request: issued.request,
  }
  const asked = { ...access, operation: issued.admission }
  expect(await f.source.guard.verify({ ...asked, principal: 'alice' })).toEqual({ kind: 'trusted' })
  f.deleteParent()
  expect(await f.source.guard.verify({ ...asked, principal: 'alice' })).toEqual({ kind: 'trusted' })
  expect(await f.source.guard.verify({ ...asked, principal: 'mallory' })).toMatchObject({
    kind: 'forged',
  })
  f.loseSubject()
  expect(await f.source.guard.verify({ ...asked, principal: 'alice' })).toMatchObject({
    kind: 'unavailable',
  })
})

it('a parent that is still there but cannot be read for a moment does not let the stored binding stand', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  const asked = {
    tenant: f.parent.tenant,
    call: issued.call,
    admission: issued.admission,
    request: issued.request,
    operation: issued.admission,
    principal: 'alice',
  }
  f.blind('read', 0)
  expect(await f.source.guard.verify(asked)).toMatchObject({ kind: 'unavailable' })
  expect(f.sighted()).toBe(false)
  expect(await f.source.guard.verify(asked)).toEqual({ kind: 'trusted' })
})

it('a slot whose parent records were deleted is still found by the binding stored when it was forwarded, for the same subject only', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  f.deleteParent()
  expect(
    ok(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })),
  ).toMatchObject({
    kind: 'bound',
    binding: { call: issued.call, admission: issued.admission },
  })
  expect(
    await f.source.forwarding.lookup({ ...f.parent, principal: 'mallory', reference: f.reference }),
  ).toMatchObject({ failure: { kind: 'denied' } })
})

it('a slot whose parent records were deleted is not found under another admission of the same call (#2099)', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  f.deleteParent()
  const other = ok(
    encodeToolInvocationRef({
      tenant: f.parent.tenant,
      call: f.parent.call,
      admission: ok(decodeToolOperationId('op-another-admission')),
    }),
  )
  expect(await f.source.forwarding.lookup({ ...f.parent, reference: other })).toMatchObject({
    failure: { kind: 'denied' },
  })
})

it('a lookup that cannot read keeps its own answer and does not fall back to the stored binding (#2099)', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  f.deleteParent()
  f.blind('read', 0)
  expect(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })).toMatchObject({
    failure: { kind: 'unavailable' },
  })
  expect(f.sighted()).toBe(false)
})

it('a slot whose parent records were deleted answers unavailable, not denied, when its stored binding cannot be read (#2099)', async () => {
  const f = await forwardingFixture()
  const issued = await f.source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (issued.kind !== 'bound') throw new Error('expected bound')
  f.deleteParent()
  f.blind('record', 0)
  expect(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })).toMatchObject({
    failure: { kind: 'unavailable' },
  })
  expect(f.sighted()).toBe(false)
})

describe('a target whose command may go to the background', () => {
  type Made = Readonly<{ line?: string; mode?: 'foreground' | 'background'; limits?: object }>
  const A = { path: 'a.txt' }
  const json = (value: unknown) => {
    const read = readJsonText(JSON.stringify(value), localArgumentLimits)
    if (read.kind !== 'ok') throw new Error(read.kind)
    return read.value
  }
  /** What the parent asks for, beside what is made ready for it: by default the very same call. */
  const forwarding = async (
    asked: Readonly<{ line?: string; name?: string; command?: string; arguments?: object }>,
    made: Made = {},
    ready: object = A,
  ) => {
    const { line, name = 'read_file', command = 'run', arguments: given = A } = asked
    const effective = JSON.stringify({ command: 'run', intent: made.line ?? line, params: ready })
    const params = { name, command, arguments: given }
    const f = await forwardingFixture({
      call: { intent: line, params },
      background: { effective },
    })
    const { mode = 'foreground' } = made
    const target = { ...f.target, mode, limits: { ...f.target.limits, ...made.limits } }
    const input = { ...f.parent, intent: { name, command, arguments: json(given) }, target }
    return { ...f, resolve: () => f.source.forwarding.resolve(input) }
  }
  const SAID = { line: 'read it' }
  const ANOTHER = {
    kind: 'rejected',
    failure: { kind: 'denied', action: 'forward-other-target' },
  }

  it.each<[string, object, Made]>([
    ['in front, as its parent waits', A, {}],
    [
      'in the background, as its arguments ask',
      { ...A, run_in_background: true },
      { mode: 'background' },
    ],
    [
      'for as long as its own tool is set to',
      A,
      { limits: { foregroundMs: 5, backgroundAfterMs: 2 } },
    ],
  ])(
    'is bound with the line of the Tools call and found again by every later check, when it waits %s',
    async (_, given, made) => {
      const f = await forwarding({ ...SAID, arguments: given }, made, given)
      const bound = await f.resolve()
      expect(bound).toMatchObject({ kind: 'bound', recovered: false })
      if (bound.kind !== 'bound') throw new Error('expected bound')
      expect(JSON.parse(bound.request.arguments.effective)).toMatchObject({ intent: 'read it' })
      expect(await f.resolve()).toMatchObject({ kind: 'bound', call: bound.call, recovered: true })
      const access = { tenant: f.parent.tenant, call: bound.call, request: bound.request }
      expect(
        await f.source.guard.verify({ ...access, principal: 'alice', operation: bound.admission }),
      ).toEqual({ kind: 'trusted' })
      expect(await f.source.recoverBinding({ ...access, admission: bound.admission })).toEqual({
        ok: { principal: 'alice' },
      })
      expect(
        ok(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })),
      ).toMatchObject({ kind: 'bound', binding: { call: bound.call } })
    },
  )

  it('is refused for its arguments when it was made ready without the line, never as not allowed', async () => {
    expect(await (await forwarding({})).resolve()).toEqual({
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'arguments',
        reason: '"run" needs "intent": one line saying why you make this call',
      },
    })
  })

  it.each<[string, Parameters<typeof forwarding>]>([
    ['another tool', [{ ...SAID, name: 'write_file' }]],
    ['another command', [{ ...SAID, command: 'walk' }]],
    ['other arguments', [{ ...SAID, arguments: { path: 'b.txt' } }]],
    ['a line, where the parent gives none', [{}, SAID]],
    ['another line', [SAID, { line: 'something else' }]],
    ['a wait behind that nobody asked for', [SAID, { mode: 'background' }]],
    [
      'a wait in front where its arguments ask for one behind',
      [
        { ...SAID, arguments: { ...A, run_in_background: true } },
        {},
        { ...A, run_in_background: true },
      ],
    ],
  ])('is refused as another call when it was made ready for %s', async (_, call) => {
    expect(await (await forwarding(...call)).resolve()).toEqual(ANOTHER)
  })
})

it.each(['foregroundMs', 'backgroundAfterMs'] as const)(
  'a target waits no other time than its parent is given: %s',
  async limit => {
    const resolved = async (own: number | null) => {
      const f = await forwardingFixture({ parentLimits: { [limit]: 9 } })
      const target = { ...f.target, limits: { ...f.target.limits, [limit]: own } }
      return f.source.forwarding.resolve({ ...f.parent, intent: f.intent, target })
    }
    expect(await resolved(9)).toMatchObject({ kind: 'bound' })
    for (const own of [null, 5, 99])
      expect(await resolved(own)).toMatchObject({
        kind: 'rejected',
        failure: { kind: 'denied', action: 'forward-other-target' },
      })
  },
)

it('a target carries no line when its command stays in front, whatever the parent says', async () => {
  const f = await forwardingFixture({ call: { intent: 'use a tool', params: READ_A } })
  const input = { ...f.parent, intent: f.intent, target: f.target }
  expect((await f.source.forwarding.resolve(input)).kind).toBe('bound')
  expect(await f.source.forwarding.resolve(input)).toMatchObject({ recovered: true })
})

it('a parent that names no target is refused for its arguments, never as not allowed', async () => {
  const f = await forwardingFixture({ call: { params: { arguments: {} } } })
  expect(
    await f.source.forwarding.resolve({ ...f.parent, intent: f.intent, target: f.target }),
  ).toEqual({
    kind: 'rejected',
    failure: { kind: 'invalid', field: 'arguments', reason: 'they name no target' },
  })
})

it('a kept target that is not the one its parent was given is refused as another one, never bound again', async () => {
  const f = await forwardingFixture()
  const input = { ...f.parent, intent: f.intent, target: f.target }
  expect((await f.source.forwarding.resolve(input)).kind).toBe('bound')
  const domain = sourceDomain(f.parent.tenant, forwardingConsumer(f.parent.call))
  const read = await f.memory.read(domain)
  const [row] = read.kind === 'complete' ? read.records : []
  if (read.kind !== 'complete' || row?.kind !== 'host') throw new Error('expected a kept target')
  const value = row.host.value as { origin: object }
  const origin = { ...value.origin, intentDigest: 'another' }
  const record = { ...row, host: { ...row.host, value: { ...value, origin } } }
  const written = await f.memory.commit({
    domain,
    expected: read.revision,
    revision: nextSourceRevision(read.revision),
    writes: [{ kind: 'put', record }],
  })
  expect(written.kind).toBe('committed')
  const other = { kind: 'denied', action: 'forward-other-binding' }
  expect(await f.source.forwarding.resolve(input)).toEqual({ kind: 'rejected', failure: other })
  expect(await f.source.forwarding.lookup({ ...f.parent, reference: f.reference })).toEqual({
    failure: other,
  })
})
