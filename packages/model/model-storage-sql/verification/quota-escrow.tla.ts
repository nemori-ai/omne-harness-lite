import {
  admit,
  applyAsk,
  applyGive,
  givenBack,
  promise,
  slotQuotaOf,
  tenantQuotaOf,
  type SlotQuota,
  type TenantQuota,
} from '../src/quota-escrow.ts'

const SHARE = 1
let tenant: TenantQuota = tenantQuotaOf(SHARE)
let slotA: SlotQuota = slotQuotaOf(0)
let slotB: SlotQuota = slotQuotaOf(0)
let giveSent = false
let giveAppliedOnTenant = false
let askA = false
let askB = false

export const step1AskA = () => {
  if (askA) return
  askA = true
  tenant = applyAsk(tenant, { kind: 'ask', number: 'a1', slot: 'A' })
  slotA = { ...slotA, allocated: tenant.allocated['A'] ?? 0 }
}

export const step2PromiseA = () => {
  if (!askA || giveSent) return
  slotA = promise(slotA)
  giveSent = true
}

export const step3TenantAppliesGiveA = () => {
  if (!giveSent || giveAppliedOnTenant) return
  tenant = applyGive(tenant, { kind: 'give', number: 'g1', slot: 'A' })
  giveAppliedOnTenant = true
}

export const step4AskB = () => {
  if (!giveAppliedOnTenant || askB) return
  askB = true
  tenant = applyAsk(tenant, { kind: 'ask', number: 'a2', slot: 'B' })
  slotB = { ...slotB, allocated: tenant.allocated['B'] ?? 0 }
}

export const step5SlotAGivenBack = () => {
  if (!giveAppliedOnTenant || slotA.promised <= 0) return
  slotA = givenBack(slotA, { kind: 'give', number: 'g1', slot: 'A' })
}

export const step6AdmitA = () => {
  const r = admit(slotA)
  if (r.kind === 'admitted') slotA = r.next
}

export const step7AdmitB = () => {
  const r = admit(slotB)
  if (r.kind === 'admitted') slotB = r.next
}

export const invTotalInUseWithinShare = () => slotA.inUse + slotB.inUse <= SHARE
