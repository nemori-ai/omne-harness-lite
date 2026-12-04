import { expect, it } from 'vitest'
import { canonicalDigest, type CallRecord, type ToolLedgerStore } from '@omne-harness/tool'
import { decodeToolOperationId, decodeToolCallId } from '@omne-harness/tool-contract'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { TOOL_FORWARDING_OWNER } from '@omne-harness/tool-host-local'
import {
  admittedTargetResidency,
  currentTargetResidency,
  withTargetResidency,
} from '../../../src/rows/tool-runtime/target-policy.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { okOf } from '../../entry/support.ts'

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
    const atStart = admittedTargetResidency(store, {
      qualify: async target => {
        qualified.push(target)
        return { kind: 'allowed' }
      },
    })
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
