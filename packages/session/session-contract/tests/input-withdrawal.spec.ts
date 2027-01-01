import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decide,
  ingressOperations,
  type SessionCommand,
  type SessionId,
} from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { decodeEntry } from '../src/entries.ts'
import { open, scene } from './scene.ts'

type Scene = ReturnType<typeof scene>
type Base = Readonly<{ tenant: TenantId; session: SessionId }>

function tenantText(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('fixture tenant did not encode')
  return encoded.value
}

const operationsOf = (base: Base, acceptId: string) =>
  ingressOperations(tenantText(base.tenant), base.session, acceptId)

const acceptCommand = (
  base: Base,
  acceptId: string,
): Extract<SessionCommand, { kind: 'accept' }> => ({
  kind: 'accept',
  input: {
    ...base,
    operation: operationsOf(base, acceptId).message,
    value: ordinaryInput(acceptId),
  },
})

const accept = (s: Scene, acceptId: string) => s.commit(acceptCommand(s.base, acceptId))

const recordCommand = (
  s: Scene,
  acceptId: string,
  operation = operationsOf(s.base, acceptId).command,
) =>
  s.commit({
    kind: 'recordCommand',
    input: { ...s.base, operation, name: 'omne:model', args: 'fast', acceptId },
  })

const withdraw = (
  s: Scene,
  acceptId: string,
  operation = operationsOf(s.base, acceptId).withdrawal,
) => s.commit({ kind: 'withdrawInput', input: { ...s.base, operation, acceptId } })

const urgent = (s: Scene, acceptId: string, run: string | null) =>
  s.commit({
    kind: 'interrupt',
    input: {
      ...s.base,
      operation: operationsOf(s.base, acceptId).message,
      run: run as never,
      urgent: ordinaryInput(acceptId),
      decision: evidence('person'),
    },
  })

// The table of a withdrawal against the original input it names (packages/session/SPEC.md,
// 「受理与输入」): open, admitted, withdrawn, and admitted with the withdrawal confirmed.
describe('a withdrawal before the original input arrives', () => {
  it('is withdrawn, and the input and the command it parses into are refused afterwards', async () => {
    const s = scene()
    await s.create()
    expect(succeeded(await withdraw(s, 'a1'), 'withdraw').kind).toBe('withdrawn')
    expect(await accept(s, 'a1')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await recordCommand(s, 'a1')).toMatchObject({ failure: { kind: 'conflict' } })
    expect((await s.read()).pending).toEqual([])
  })

  it('refuses an urgent input under the withdrawn accept id as well', async () => {
    const s = await open()
    succeeded(await withdraw(s, 'a1'), 'withdraw')
    expect(await urgent(s, 'a1', null)).toMatchObject({ failure: { kind: 'conflict' } })
  })
})

describe('a withdrawal after the original input was admitted', () => {
  it('answers already accepted with the original receipt, and the input sent again still recalls it', async () => {
    const s = scene()
    await s.create()
    const admitted = succeeded(await accept(s, 'a1'), 'accept')
    const answer = succeeded(await withdraw(s, 'a1'), 'withdraw')
    expect(answer).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: admitted.operation, revision: admitted.revision },
    })
    const again = succeeded(await accept(s, 'a1'), 'the input sent again')
    expect(again).toMatchObject({ operation: admitted.operation, recovered: true })
  })

  it('answers already accepted when the input was parsed into a command and recorded', async () => {
    const s = scene()
    await s.create()
    const recorded = succeeded(await recordCommand(s, 'a1'), 'record the command')
    const answer = succeeded(await withdraw(s, 'a1'), 'withdraw')
    expect(answer).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: recorded.operation },
    })
    expect(recorded.operation).toBe(operationsOf(s.base, 'a1').command)
  })

  it('answers already accepted for an urgent input that went into the Run', async () => {
    const s = await open()
    succeeded(await urgent(s, 'a1', null), 'urgent input')
    expect(succeeded(await withdraw(s, 'a1'), 'withdraw').kind).toBe('already-accepted')
  })

  it('answers withdrawn after an urgent input was refused, and refuses that input afterwards', async () => {
    const s = await open()
    expect(await urgent(s, 'a1', 'run-that-is-not-there')).toMatchObject({
      failure: { kind: 'invalid', field: 'intent' },
    })
    expect(succeeded(await withdraw(s, 'a1'), 'withdraw').kind).toBe('withdrawn')
    expect(await urgent(s, 'a1', null)).toMatchObject({ failure: { kind: 'conflict' } })
  })
})

describe('the entry a withdrawal leaves in the log', () => {
  const lastEntry = (s: Scene) => {
    const row = s.port.controls.entriesOf(s.base.tenant, s.base.session).at(-1)
    const decoded = row === undefined ? null : decodeEntry(row)
    if (decoded === null || !('ok' in decoded)) throw new Error('no entry')
    return decoded.ok
  }

  it('confirms the acceptance of an input already admitted, naming the original message and its admission', async () => {
    const s = scene()
    await s.create()
    const admitted = succeeded(await accept(s, 'a1'), 'accept')
    succeeded(await withdraw(s, 'a1'), 'withdraw')
    expect(lastEntry(s)).toMatchObject({
      kind: 'intake.acceptance-confirmed',
      original: operationsOf(s.base, 'a1').message,
      admitted: admitted.operation,
    })
  })

  it('names the command an input was parsed into as the admission', async () => {
    const s = scene()
    await s.create()
    const recorded = succeeded(await recordCommand(s, 'a1'), 'record the command')
    succeeded(await withdraw(s, 'a1'), 'withdraw')
    expect(lastEntry(s)).toMatchObject({
      kind: 'intake.acceptance-confirmed',
      original: operationsOf(s.base, 'a1').message,
      admitted: recorded.operation,
    })
  })

  it('says withdrawn for an input that was not admitted', async () => {
    const s = scene()
    await s.create()
    succeeded(await withdraw(s, 'a1'), 'withdraw')
    expect(lastEntry(s)).toMatchObject({
      kind: 'intake.withdrawn',
      original: operationsOf(s.base, 'a1').message,
    })
  })
})

describe('the same withdrawal again', () => {
  it('recalls the same decision, whichever it was', async () => {
    const s = scene()
    await s.create()
    const first = succeeded(await withdraw(s, 'a1'), 'first')
    const again = succeeded(await withdraw(s, 'a1'), 'again')
    expect(again).toMatchObject({
      kind: first.kind,
      receipt: { operation: first.receipt.operation, recovered: true },
    })
    succeeded(await accept(s, 'b1'), 'accept b1')
    const confirmed = succeeded(await withdraw(s, 'b1'), 'withdraw b1')
    const recalled = succeeded(await withdraw(s, 'b1'), 'withdraw b1 again')
    expect(recalled).toMatchObject({
      kind: 'already-accepted',
      admitted: confirmed.kind === 'already-accepted' ? confirmed.admitted : {},
    })
    expect(recalled.receipt.recovered).toBe(true)
  })
})

describe('what a withdrawal does not touch', () => {
  it('leaves the other inputs of the session and the Run as they were', async () => {
    const s = await open()
    const before = await s.active()
    succeeded(await withdraw(s, 'a1'), 'withdraw')
    succeeded(await accept(s, 'b1'), 'another input')
    expect(await s.read()).toMatchObject({ run: { kind: 'active', run: before.run.run } })
    expect((await s.read()).pending).toContain('b1')
  })

  it('is decided on an archived session as well', async () => {
    const s = scene()
    await s.create()
    await s.control('archive')
    expect(succeeded(await withdraw(s, 'a1'), 'withdraw').kind).toBe('withdrawn')
  })
})

describe('what a withdrawal refuses', () => {
  it('answers denied for a session that does not exist', async () => {
    const s = scene()
    expect(await withdraw(s, 'a1')).toMatchObject({ failure: { kind: 'denied' } })
  })

  it('answers invalid for an operation that is not the derived withdrawal', async () => {
    const s = scene()
    await s.create()
    expect(await withdraw(s, 'a1', operationId('elsewhere'))).toMatchObject({
      failure: { kind: 'invalid' },
    })
  })

  it('answers invalid for a recorded command whose operation is not derived from its accept id', async () => {
    const s = scene()
    await s.create()
    expect(await recordCommand(s, 'a1', operationId('elsewhere'))).toMatchObject({
      failure: { kind: 'invalid' },
    })
  })

  it('answers unavailable when the store did not give the facts of the input', async () => {
    const s = scene()
    await s.create()
    const snapshot = await s.read()
    expect(
      decide(snapshot, acceptCommand(s.base, 'a1'), [], null, { compaction: null }),
    ).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'unavailable' },
    })
  })

  it('answers unavailable, not withdrawn, when the store did not give a withdrawal the facts of its input', async () => {
    const s = scene()
    await s.create()
    const command: SessionCommand = {
      kind: 'withdrawInput',
      input: { ...s.base, operation: operationsOf(s.base, 'a1').withdrawal, acceptId: 'a1' },
    }
    const snapshot = await s.read()
    expect(decide(snapshot, command, [], null, { compaction: null })).toMatchObject({
      kind: 'rejected',
      failure: { kind: 'unavailable' },
    })
    expect(
      decide(snapshot, command, [], null, {
        compaction: null,
        ingress: { withdrawn: false, admitted: null },
      }),
    ).toMatchObject({ kind: 'entries', withdrawal: { admitted: null } })
  })
})
