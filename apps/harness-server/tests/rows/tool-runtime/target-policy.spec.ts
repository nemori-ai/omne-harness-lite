import { describe, expect, it } from 'vitest'
import { canonicalDigest, type CallRecord, type ToolLedgerStore } from '@omne-harness/tool'
import {
  decodeToolCallId,
  decodeToolOperationId,
  type FixedToolRequest,
} from '@omne-harness/tool-contract'
import { succeed } from '@omne-harness/operation-result'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import {
  SOURCE_ENTRY_SETTINGS,
  TOOL_FORWARDING_OWNER,
  TOOL_PROGRAM_OWNER,
  type ToolTargetAvailability,
} from '@omne-harness/tool-host-local'
import {
  admittedTargetResidency,
  currentTargetResidency,
  withTargetResidency,
} from '../../../src/rows/tool-runtime/target-policy.ts'
import type { SourcedEntries } from '../../../src/entry/tool-entry-sources.ts'
import type { TargetView } from '../../../src/entry/tool-target-residency.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { okOf } from '../../entry/support.ts'

const NOBODY = {
  view: () => undefined,
  sourced: () => ({}) as never,
  mayStillCome: async () => false,
  release: () => ({ kind: 'unavailable' }) as never,
}

it('applies target residency to new admissions while retaining custody of an exactly admitted call', async () => {
  const w = await forwardWorld()
  try {
    const request = w.request('Shell')
    const operation = okOf(decodeToolOperationId('original-admission'), 'operation')
    const input = { principal: w.principal, tenant: w.tenant, call: w.call, operation, request }
    const revision = okOf(decodeToolRevision('1'), 'revision')
    let admitted: CallRecord | null = null
    let reads = 0,
      checks = 0
    const store: ToolLedgerStore = {
      durability: 'none',
      scanPending: () => Promise.resolve({ kind: 'page', calls: [], more: false }),
      usage: () => Promise.resolve({ kind: 'page', facts: [], undated: 0, more: false }),
      due: async () => ({ kind: 'complete', entries: [] }),
      definition: async () => ({ kind: 'complete', definition: null }),
      readRecord: async () => {
        throw new Error('source policy requires a complete call snapshot')
      },
      read: async () => {
        reads++
        return {
          kind: 'complete',
          revision,
          records: admitted === null ? [] : [{ kind: 'call', call: admitted }],
        }
      },
      commit: async () => {
        throw new Error('source policy must not write')
      },
    }
    const guard = withTargetResidency({ verify: async () => ({ kind: 'trusted' }) }, store, {
      qualify: async () => {
        checks++
        return { kind: 'denied', reason: 'current-target-denied' }
      },
    })
    expect(await guard.verify(input)).toEqual({ kind: 'denied', reason: 'current-target-denied' })
    expect(checks).toBe(1)
    admitted = {
      tenant: w.tenant,
      call: w.call,
      admission: operation,
      request,
      initiator: { owner: 'fixture', subject: 'session', revision: '1' },
      state: {
        call: w.call,
        label: { intent: null, tool: 'read_file', command: null, preview: '' },
        revision,
        foreground: null,
        effect: { kind: 'not-started' },
        execution: { kind: 'not-started' },
        timing: { kind: 'paused', accumulatedMs: '0' },
        queue: { kind: 'none' },
        controls: [],
        delivery: null,
        supplements: [],
        phase: 'accepted',
        wait: { kind: 'none' },
        relation: 'foreground',
        source: {
          owner: 'fixture',
          record: 'call',
          revision: '1',
          digest: canonicalDigest(request),
        },
      },
      preparations: [],
      environment: null,
      start: null,
      startRejection: null,
      execution: null,
    }
    expect(await guard.verify(input)).toEqual({ kind: 'trusted' })
    expect(checks).toBe(1)
    expect(
      await guard.verify({
        ...input,
        request: {
          ...request,
          arguments: { ...request.arguments, effective: '{"command":"changed"}' },
        },
      }),
    ).toMatchObject({ kind: 'forged' })
    expect(
      await guard.verify({
        ...input,
        operation: okOf(decodeToolOperationId('other-admission'), 'operation'),
      }),
    ).toMatchObject({ kind: 'forged' })
    const before = reads
    const forged = withTargetResidency(
      { verify: async () => ({ kind: 'forged', reason: 'source' }) },
      store,
      {
        qualify: async () => {
          throw new Error('must not authorize forged provenance')
        },
      },
    )
    expect(await forged.verify(input)).toEqual({ kind: 'forged', reason: 'source' })
    expect(reads).toBe(before)
    const qualified = [] as unknown[]
    const atStart = admittedTargetResidency(
      store,
      {
        qualify: async target => {
          qualified.push(target)
          return { kind: 'allowed' }
        },
      },
      NOBODY,
    )
    const startInput = {
      ...input,
      operation: okOf(decodeToolOperationId('later-start'), 'operation'),
    }
    expect(await atStart.qualify(startInput)).toEqual({ kind: 'allowed' })
    expect(qualified).toEqual([startInput])
    expect(
      await atStart.qualify({ ...input, call: okOf(decodeToolCallId('another-call'), 'call') }),
    ).toMatchObject({ kind: 'denied' })
    expect(
      await atStart.qualify({
        ...input,
        request: {
          ...request,
          arguments: { ...request.arguments, effective: '{"command":"altered"}' },
        },
      }),
    ).toMatchObject({ kind: 'denied' })
    admitted = null
    expect(await atStart.qualify(input)).toMatchObject({ kind: 'unavailable' })
    expect(qualified).toHaveLength(1)
    const unavailable = admittedTargetResidency(
      {
        ...store,
        read: async () => {
          throw new Error('offline')
        },
      },
      {
        qualify: async () => {
          throw new Error('must not qualify without original source')
        },
      },
      NOBODY,
    )
    expect(await unavailable.qualify(input)).toMatchObject({ kind: 'unavailable' })
  } finally {
    await w.close()
  }
})

it('rechecks residency at start without withdrawing custody or restricting direct resident calls', async () => {
  const w = await forwardWorld()
  try {
    let disclose = true
    const policy = currentTargetResidency(() => (disclose ? w.view : undefined))
    const direct = {
      principal: w.principal,
      tenant: w.tenant,
      call: w.call,
      request: w.request('ToyEcho'),
    }
    const forwarded = {
      ...direct,
      request: {
        ...direct.request,
        consumer: { ...direct.request.consumer, owner: TOOL_FORWARDING_OWNER },
      },
    }
    expect(await policy.qualify(forwarded)).toEqual({ kind: 'allowed' })
    expect(await policy.qualify(direct)).toEqual({
      kind: 'denied',
      reason: 'nonresident-tools-require-forwarding',
    })
    w.setToyResident(true)
    expect(await policy.qualify(forwarded)).toEqual({
      kind: 'denied',
      reason: 'resident-tools-require-direct-call',
    })
    expect(await policy.qualify(direct)).toEqual({ kind: 'allowed' })
    w.setToyResident(false)
    expect(await policy.qualify(direct)).toMatchObject({ kind: 'denied' })
    expect(
      await policy.qualify({
        ...direct,
        request: {
          ...direct.request,
          consumer: { ...direct.request.consumer, owner: 'trusted-maintainer' },
        },
      }),
    ).toEqual({ kind: 'allowed' })
    disclose = false
    expect(await policy.qualify(direct)).toMatchObject({ kind: 'unavailable' })
    expect(await policy.qualify(forwarded)).toMatchObject({ kind: 'unavailable' })
  } finally {
    await w.close()
  }
})

it('lets a call a loop makes for itself reach a tool the view lists, resident or not; the same call from the model still needs a resident one', async () => {
  const w = await forwardWorld()
  try {
    const policy = currentTargetResidency(() => w.view)
    const direct = {
      principal: w.principal,
      tenant: w.tenant,
      call: w.call,
      request: w.request('ToyEcho'),
    }
    const at = (position: string) => ({
      ...direct,
      request: { ...direct.request, consumer: { ...direct.request.consumer, position } },
    })
    expect(await policy.qualify(direct)).toEqual({
      kind: 'denied',
      reason: 'nonresident-tools-require-forwarding',
    })
    expect(await policy.qualify(at('loop-call-3'))).toEqual({ kind: 'allowed' })
    expect(await policy.qualify(at('loop-detach-4-a1'))).toEqual({ kind: 'allowed' })
    w.setToyResident(true)
    expect(await policy.qualify(at('loop-call-3'))).toEqual({ kind: 'allowed' })
  } finally {
    await w.close()
  }
})

type Waited = Parameters<typeof admittedTargetResidency>[2]
type Adoptions = Readonly<{ owner: string; name: string; revision: string; digest: string }>

describe('the target of a call that waited', () => {
  const NAME = 'weather__chart'
  const adopted = (name: string, digest: string): Adoptions => ({
    owner: 'test',
    name,
    revision: '1',
    digest,
  })
  const AUTHOR = adopted('author', 'sha256:author')
  const vocabulary = adopted('json-schema', 'sha256:vocabulary')
  const text = (value: string) => ({ kind: 'string', value }) as const
  const command = (name: string, type = 'string', more: object = {}) => ({
    name,
    summary: 'draws',
    parameters: {
      kind: 'declared',
      value: {
        schema: { kind: 'object', entries: [{ key: 'type', value: text(type) }] },
        vocabulary,
        descriptions: [],
      },
    },
    release: { gate: 'invoke' },
    ...more,
  })
  const tool = (version: string, commands: readonly object[], executor = AUTHOR) => ({
    executor,
    definition: {
      kind: 'commands',
      name: NAME,
      adoption: adopted(NAME, `sha256:${version}`),
      declarations: { adoption: adopted('declarations', 'sha256:declared'), environment: null },
      gates: [
        { id: 'invoke', title: 'Draw', default: 'ask' },
        { id: 'spend', title: 'Pay', default: 'ask' },
      ],
      commands,
    },
  })
  const DRAW = command('draw')
  const V1 = tool('v1', [DRAW])
  const AROUND = tool('v2', [
    { ...DRAW, summary: 'draws it', program: { kind: 'open' } },
    command('wipe'),
  ])
  const PARAMETERS = tool('v3', [command('draw', 'number')])
  const EFFECT = tool('v4', [command('draw', 'string', { consequence: 'grave' })])
  const GATE = tool('v5', [command('draw', 'string', { release: { gate: 'spend' } })])
  const WITHOUT = tool('v6', [command('wipe')])
  const REBUILT = tool('v7', [DRAW], adopted('author', 'sha256:another'))
  type Tool = typeof V1

  const entryOf = ({ executor, definition }: Tool) => ({
    executor,
    definition,
    availability: { kind: 'available' },
  })
  const nobody: Waited = {
    view: () => ({ read: async () => succeed({ entries: [] }) }) as unknown as TargetView,
    sourced: () => {
      throw new Error('no source is asked')
    },
    mayStillCome: async () => false,
    release: () => ({ kind: 'unavailable' }) as never,
  }
  /** A source that listed `last` at some time, and answers `now` when asked. */
  const inSource = (last: Tool | null, now: Tool | 'absent' | 'unread') => {
    const sourced = {
      owns: () => true,
      entry: () => (last === null ? undefined : entryOf(last)),
      look: async () =>
        typeof now === 'string'
          ? { kind: now, why: 'away' }
          : { kind: 'listed', entry: entryOf(now) },
    }
    return { ...nobody, sourced: () => sourced as unknown as SourcedEntries }
  }
  const inRelease = (shipped: Tool | 'none' | 'unread', up = true): Waited => {
    const entries =
      typeof shipped === 'string'
        ? []
        : [{ asset: { name: NAME, adoption: shipped.definition.adoption }, module: shipped }]
    const key = { layer: { kind: 'official' }, asset: { name: NAME } }
    const seen = typeof shipped === 'string' ? [] : [{ key, knownDefinition: shipped.definition }]
    return {
      ...nobody,
      view: () =>
        ({ read: async () => succeed({ entries: up ? seen : [] }) }) as unknown as TargetView,
      release: () =>
        (shipped === 'unread'
          ? { kind: 'unavailable' }
          : { kind: 'trusted', manifest: { entries } }) as never,
    }
  }

  const AT_FIRST: ToolTargetAvailability<unknown> = {
    qualify: async () => ({ kind: 'denied', reason: 'as at first' }),
  }
  type Given = Readonly<{ owner?: string; facts?: object; atFirst?: typeof AT_FIRST }>

  async function judged(
    waited: Waited,
    layer: 'official' | 'tenant' | 'held',
    { owner = '@omne-harness/agent', facts = SUSPENDED, atFirst = AT_FIRST }: Given = {},
  ) {
    const w = await forwardWorld()
    try {
      const request = {
        ...w.request('Shell'),
        command: 'draw',
        consumer: { owner, work: 'w', position: '1', purpose: 'action' },
        settings: layer === 'tenant' ? SOURCE_ENTRY_SETTINGS : adopted('settings', 'sha256:own'),
        availability: {
          kind: 'available',
          layer: layer === 'official' ? { kind: layer } : { kind: 'tenant', tenant: w.tenant },
          ...V1,
        },
      } as unknown as FixedToolRequest
      const input = { principal: w.principal, tenant: w.tenant, call: w.call, request }
      const store = {
        read: async () => ({
          kind: 'complete',
          revision: '1',
          records: [{ kind: 'call', call: { ...input, ...facts } }],
        }),
      } as unknown as ToolLedgerStore
      return await admittedTargetResidency(store, atFirst, waited).qualify(input)
    } finally {
      await w.close()
    }
  }
  const SUSPENDED = { state: { phase: 'suspended' }, start: { kind: 'start' } }
  const lost = (what: string) => ({ kind: 'denied', reason: `target-${what}` })
  const GONE = lost('gone')
  const WAITS = expect.objectContaining({ kind: 'unavailable' })

  it('is judged as before while the call has not waited, and by its command once it is about to go on', async () => {
    const waited = inSource(V1, V1)
    const queued = { state: { phase: 'queued' }, start: null }
    expect(await judged(waited, 'tenant', { facts: queued })).toMatchObject({
      reason: 'as at first',
    })
    const starting = { state: { phase: 'starting' }, start: { kind: 'resume' } }
    expect(await judged(waited, 'tenant', { facts: starting })).toEqual({ kind: 'allowed' })
  })

  it.each(['@omne-harness/agent', TOOL_FORWARDING_OWNER, TOOL_PROGRAM_OWNER])(
    'goes on whichever way it was called, now that the tool is called another way: %s',
    async owner => {
      expect(await judged(inSource(V1, V1), 'tenant', { owner })).toEqual({
        kind: 'allowed',
      })
    },
  )

  it.each([
    ['as it was', V1, V1, { kind: 'allowed' }],
    ['changed around its command', V1, AROUND, { kind: 'allowed' }],
    ['not listed yet, and then as it was', null, V1, { kind: 'allowed' }],
    ['not listed yet, and not to be read now', null, 'unread', WAITS],
    ['misread once, and as it was when asked again', PARAMETERS, V1, { kind: 'allowed' }],
    ['as it was when it was listed, and not to be read now', V1, 'unread', WAITS],
    ['as it was when it was listed, and of another owner now', V1, REBUILT, lost('owner')],
    ['with other parameters', V1, PARAMETERS, lost('parameters')],
    ['with another effect', V1, EFFECT, lost('effect')],
    ['under another gate', V1, GATE, lost('gate')],
    ['without the command', V1, WITHOUT, GONE],
    ['not listed any more', V1, 'absent', GONE],
  ] as const)('in a source, %s', async (_name, last, now, verdict) => {
    expect(await judged(inSource(last, now), 'tenant')).toEqual(verdict)
  })

  it('in a source that another is still to put it into, waits for that one', async () => {
    const coming = {
      ...inSource(null, 'absent'),
      mayStillCome: async (_tenant: unknown, name: string) => name === NAME,
    }
    expect(await judged(coming, 'tenant')).toEqual(WAITS)
  })

  it.each([
    ['as it was', inRelease(V1), { kind: 'allowed' }],
    ['as it was, its Plugin down', inRelease(V1, false), { kind: 'allowed' }],
    ['built again, its command as it was', inRelease(AROUND), { kind: 'allowed' }],
    ['built again, its Plugin down', inRelease(AROUND, false), WAITS],
    ['with other parameters', inRelease(PARAMETERS), lost('parameters')],
    ['by another author', inRelease(REBUILT), lost('executor')],
    ['by another author, its Plugin down', inRelease(REBUILT, false), lost('executor')],
    ['without the command', inRelease(WITHOUT), GONE],
    ['shipped no more', inRelease('none'), GONE],
    ['of a release that cannot be read', inRelease('unread'), WAITS],
  ] as const)('in the release, %s', async (_name, waited, verdict) => {
    expect(await judged(waited, 'official')).toEqual(verdict)
  })

  it.each([
    ['of the one it was fixed with', V1, { kind: 'allowed' }],
    ['of another owner', { ...REBUILT, definition: V1.definition }, lost('of-another-owner')],
  ] as const)('of a source, at a first start, %s', async (_name, listed, verdict) => {
    const { view, sourced } = inSource(listed, 'unread')
    const atFirst = currentTargetResidency(view, sourced)
    const queued = { state: { phase: 'queued' }, start: null }
    const given = { owner: TOOL_FORWARDING_OWNER, facts: queued, atFirst }
    expect(await judged(inSource(listed, 'unread'), 'tenant', given)).toEqual(verdict)
  })

  it('held by the tenant waits: no call of one is known to wait, and nothing tells it is gone', async () => {
    expect(await judged(nobody, 'held')).toEqual(WAITS)
  })

  it('is not judged at all where the session cannot be read, and refused where it is not the one asking', async () => {
    const reading = (kind: string) =>
      ({
        ...nobody,
        view: () => ({ read: async () => ({ failure: { kind, action: 'catalog-view' } }) }),
      }) as unknown as Waited
    expect(await judged(reading('unavailable'), 'official')).toEqual(WAITS)
    expect(await judged(reading('denied'), 'official')).toEqual({
      kind: 'denied',
      reason: 'catalog-view',
    })
    expect(await judged({ ...nobody, view: () => undefined }, 'official')).toEqual(WAITS)
  })
})
