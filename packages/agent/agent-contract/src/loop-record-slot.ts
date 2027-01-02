import { fail, succeed } from '@omne-harness/operation-result'
import { decodeConsumptionId } from './identity.ts'
import type { LoopSlot } from './loop-act.ts'
import { fields, identity, isPlain, oneOf, type Read } from './loop-record-reading.ts'

export function slot(value: unknown): Read<LoopSlot> {
  if (!isPlain(value)) return fail('the slot is not an object')
  const kind = oneOf(
    value['kind'],
    ['received', 'background', 'denied', 'refused'] as const,
    'the slot',
  )
  if (!('ok' in kind)) return kind
  if (kind.ok === 'received') {
    const read = fields(value, ['kind', 'consumption'], 'the slot')
    if (!('ok' in read)) return read
    const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
    return 'ok' in consumption
      ? succeed({ kind: 'received', consumption: consumption.ok })
      : consumption
  }
  if (kind.ok === 'refused') {
    const read = fields(value, ['kind', 'reason'], 'the slot')
    if (!('ok' in read)) return read
    const reason = read.ok['reason']
    return typeof reason === 'string'
      ? succeed({ kind: 'refused', reason })
      : fail('the reason is not text')
  }
  const read = fields(value, ['kind'], 'the slot')
  return 'ok' in read ? succeed({ kind: kind.ok }) : read
}
