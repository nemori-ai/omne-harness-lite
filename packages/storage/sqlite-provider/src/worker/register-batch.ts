import type { RegisterBatchReply, RegisterReply, RegistrationSpec } from './protocol.ts'

export type StoredRegistrationRecord = Readonly<{ manifestDigest: string; participants: string }>

export type RegisterBatchItem = Readonly<{
  spec: RegistrationSpec
  stored: StoredRegistrationRecord | undefined
}>

export type RegisterBatchSlot =
  | Readonly<{ kind: 'reply'; reply: RegisterReply }>
  | Readonly<{ kind: 'fresh' }>
  | Readonly<{ kind: 'duplicate' }>

export type RegisterBatchPrecheck = Readonly<{
  slots: readonly RegisterBatchSlot[]
  fresh: readonly RegistrationSpec[]
}>

function sameSpec(left: RegistrationSpec, right: RegistrationSpec): boolean {
  return (
    left.manifestDigest === right.manifestDigest &&
    JSON.stringify([...left.participants].sort()) === JSON.stringify([...right.participants].sort())
  )
}

function sameStored(stored: StoredRegistrationRecord, spec: RegistrationSpec): boolean {
  return (
    stored.manifestDigest === spec.manifestDigest &&
    stored.participants === JSON.stringify([...spec.participants].sort())
  )
}

export function precheckRegisterBatch(items: readonly RegisterBatchItem[]): RegisterBatchPrecheck {
  const slots: RegisterBatchSlot[] = []
  const fresh: RegistrationSpec[] = []
  const seen = new Map<string, RegistrationSpec>()
  for (const item of items) {
    if (item.stored !== undefined) {
      slots.push({
        kind: 'reply',
        reply: sameStored(item.stored, item.spec) ? { kind: 'registered' } : { kind: 'conflict' },
      })
      continue
    }
    const prior = seen.get(item.spec.combinationVersion)
    if (prior !== undefined) {
      slots.push(
        sameSpec(prior, item.spec)
          ? { kind: 'duplicate' }
          : { kind: 'reply', reply: { kind: 'conflict' } },
      )
      continue
    }
    seen.set(item.spec.combinationVersion, item.spec)
    fresh.push(item.spec)
    slots.push({ kind: 'fresh' })
  }
  return { slots, fresh }
}

export function settleRegisterBatch(
  precheck: RegisterBatchPrecheck,
  replacement: RegisterReply,
): RegisterBatchReply {
  return {
    kind: 'batch',
    replies: precheck.slots.map(slot => (slot.kind === 'reply' ? slot.reply : replacement)),
  }
}
