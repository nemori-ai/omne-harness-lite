import { describe, expect, it } from 'vitest'
import { canonicalDigest, type CallRecord, type ToolLedgerStore } from '@omne-harness/tool'
import { decodeToolOperationId, decodeToolCallId } from '@omne-harness/tool-contract'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { SOURCE_ENTRY_SETTINGS, TOOL_FORWARDING_OWNER } from '@omne-harness/tool-host-local'
import {
  admittedTargetResidency,
  currentTargetResidency,
  targetGone,
  withTargetResidency,
} from '../../../src/rows/tool-runtime/target-policy.ts'
import type { SourcedEntries } from '../../../src/entry/tool-entry-sources.ts'
import { NOT_INCLUDED, type TargetView } from '../../../src/entry/tool-target-residency.ts'
import type { ToolRelease } from '../../../src/entry/tool-release.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { okOf } from '../../entry/support.ts'

const GONE = () => Promise.resolve(true)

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
      GONE,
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
      GONE,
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

describe('a target that is missing when a call goes on', () => {
  const missing = { qualify: async () => ({ kind: 'denied', reason: NOT_INCLUDED }) as const }
  const storing = (call: unknown) =>
    ({
      read: async () => ({ kind: 'complete', revision: '1', records: [{ kind: 'call', call }] }),
    }) as unknown as ToolLedgerStore
  const suspended = { state: { phase: 'suspended' }, start: { kind: 'start' } }

  it.each([
    ['first runs', { state: { phase: 'queued' }, start: null }, false, 'denied'],
    ['waited, and its tool is gone', suspended, true, 'denied'],
    ['waited, and nobody can tell', suspended, false, 'unavailable'],
    [
      'is about to go on, and nobody can tell',
      { state: { phase: 'starting' }, start: { kind: 'resume' } },
      false,
      'unavailable',
    ],
  ] as const)('is judged by the call: one that %s', async (_name, facts, gone, expected) => {
    const w = await forwardWorld()
    try {
      const input = {
        principal: w.principal,
        tenant: w.tenant,
        call: w.call,
        request: w.request('Shell'),
      }
      const store = storing({ ...input, ...facts })
      const policy = admittedTargetResidency(store, missing, async () => gone)
      expect((await policy.qualify(input)).kind).toBe(expected)
    } finally {
      await w.close()
    }
  })

  const NAME = 'weather__chart'
  const [V1, V2] = [{ digest: 'v1' }, { digest: 'v2' }]
  const releasing = (adoption: object | null) => () =>
    (adoption === null
      ? { kind: 'unavailable' }
      : {
          kind: 'trusted',
          manifest: { entries: [{ asset: { name: NAME, adoption } }] },
        }) as unknown as ToolRelease
  const target = (layer: 'official' | 'tenant' | 'workspace', settings = 'own') =>
    ({
      request: {
        settings: settings === 'source' ? SOURCE_ENTRY_SETTINGS : { name: 'own' },
        availability: {
          kind: 'available',
          layer: { kind: layer },
          definition: { name: NAME, adoption: V1 },
        },
      },
    }) as unknown as Parameters<ReturnType<typeof targetGone>>[0]
  const viewing = (read: object): (() => TargetView) => {
    const view = { read: async () => read }
    return () => view as unknown as TargetView
  }
  const holding = (adoptions: readonly object[], more: object = {}) =>
    viewing({
      ok: {
        entries: adoptions.map(adoption => ({ key: { asset: { name: NAME, adoption } } })),
        ...more,
      },
    })
  const listing = (adoption: object | null) => () =>
    ({
      owns: () => true,
      entry: () => (adoption === null ? undefined : { definition: { adoption } }),
    }) as unknown as SourcedEntries

  it.each([
    ['its source now lists as another', target('tenant', 'source'), holding([]), listing(V2), true],
    [
      'its source has not listed yet',
      target('tenant', 'source'),
      holding([]),
      listing(null),
      false,
    ],
    ['the tenant holds in another version', target('tenant'), holding([V2]), listing(null), true],
    [
      'its source listed just now, unchanged',
      target('tenant', 'source'),
      holding([]),
      listing(V1),
      false,
    ],
    ['the tenant holds just now, unchanged', target('tenant'), holding([V1]), listing(null), false],
    ['the tenant holds no more', target('tenant'), holding([]), listing(null), true],
    [
      'of a tenant whose tools could not be read',
      target('tenant'),
      holding([], { unread: true }),
      listing(null),
      false,
    ],
    [
      'of a session that could not be read',
      target('tenant'),
      viewing({ failure: { kind: 'unavailable' } }),
      listing(null),
      false,
    ],
    ['of a workspace no turn is open in', target('workspace'), holding([]), listing(null), false],
  ] as const)('a tool %s', async (_name, input, view, sourced, gone) => {
    expect(await targetGone(view, sourced, releasing(null))(input)).toBe(gone)
  })

  it.each([
    ['ships in another version', V2, true],
    ['still ships, and its Plugin is not up now', V1, false],
    ['cannot be read for now', null, false],
  ] as const)('a tool of a release that %s', async (_name, shipped, gone) => {
    const isGone = targetGone(holding([]), listing(null), releasing(shipped))
    expect(await isGone(target('official'))).toBe(gone)
  })
})
