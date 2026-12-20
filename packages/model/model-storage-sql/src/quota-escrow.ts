// A tenant's share of concurrent calls split across slots: a slot admits only while its allocation
// minus promises minus uses is positive, and numbered ask/give messages apply once.

export type QuotaMessage = Readonly<{ kind: 'ask' | 'give'; number: string; slot: string }>

export type SlotQuota = Readonly<{
  allocated: number
  promised: number
  inUse: number
  applied: readonly string[]
}>

/** The tenant's side: the share and what each slot was granted, with the numbers applied. */
export type TenantQuota = Readonly<{
  share: number
  allocated: Readonly<Record<string, number>>
  applied: readonly string[]
}>

export function tenantQuotaOf(share: number): TenantQuota {
  positive(share, 'share')
  return { share, allocated: {}, applied: [] }
}

export function slotQuotaOf(allocated: number): SlotQuota {
  if (!Number.isSafeInteger(allocated) || allocated < 0)
    throw new RangeError('allocated is not a nonnegative safe integer')
  return { allocated, promised: 0, inUse: 0, applied: [] }
}

function positive(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new RangeError(`${name} is not a positive safe integer`)
}

export function admit(
  quota: SlotQuota,
): Readonly<{ kind: 'admitted'; next: SlotQuota }> | Readonly<{ kind: 'full' }> {
  if (quota.allocated - quota.promised - quota.inUse <= 0) return { kind: 'full' }
  return { kind: 'admitted', next: { ...quota, inUse: quota.inUse + 1 } }
}

export function finish(quota: SlotQuota): SlotQuota {
  if (quota.inUse <= 0) throw new RangeError('no call is using a permit')
  return { ...quota, inUse: quota.inUse - 1 }
}

/** The slot hands back a permit it is not using; it says so before telling the tenant. */
export function promise(quota: SlotQuota): SlotQuota {
  if (quota.allocated - quota.promised - quota.inUse <= 0)
    throw new RangeError('the slot has no free permit to give back')
  return { ...quota, promised: quota.promised + 1 }
}

/** A new holder found the calls of its predecessor: their outcomes are unknown, their permits free. */
export function rehold(quota: SlotQuota, inFlight: number): SlotQuota {
  if (!Number.isSafeInteger(inFlight) || inFlight < 0)
    throw new RangeError('inFlight is not a nonnegative safe integer')
  return { ...quota, inUse: Math.max(0, quota.inUse - inFlight) }
}

const totalOf = (tenant: TenantQuota): number =>
  Object.values(tenant.allocated).reduce((sum, value) => sum + value, 0)

/** The tenant grants one permit, once per message number, and only while the total is below the share. */
export function applyAsk(tenant: TenantQuota, message: QuotaMessage): TenantQuota {
  if (message.kind !== 'ask') throw new TypeError('an ask message applies asks')
  const key = `ask:${message.number}`
  if (tenant.applied.includes(key)) return tenant
  const granted = totalOf(tenant) >= tenant.share ? 0 : 1
  const allocated = { ...tenant.allocated }
  allocated[message.slot] = (allocated[message.slot] ?? 0) + granted
  return { share: tenant.share, allocated, applied: [...tenant.applied, key] }
}

export function applyGive(tenant: TenantQuota, message: QuotaMessage): TenantQuota {
  if (message.kind !== 'give') throw new TypeError('a give message applies gives')
  const key = `give:${message.number}`
  if (tenant.applied.includes(key)) return tenant
  const held = tenant.allocated[message.slot] ?? 0
  const allocated = { ...tenant.allocated }
  allocated[message.slot] = Math.max(0, held - 1)
  return { share: tenant.share, allocated, applied: [...tenant.applied, key] }
}

export function givenBack(quota: SlotQuota, message: QuotaMessage): SlotQuota {
  if (message.kind !== 'give') throw new TypeError('a give message settles a promise')
  const key = `give:${message.number}`
  if (quota.applied.includes(key)) return quota
  if (quota.promised <= 0) throw new RangeError('no promise is outstanding')
  return {
    ...quota,
    allocated: Math.max(0, quota.allocated - 1),
    promised: quota.promised - 1,
    applied: [...quota.applied, key],
  }
}
