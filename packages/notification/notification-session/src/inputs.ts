import { createHash } from 'node:crypto'
import type { DeliveryUnit } from '@omne-harness/notification-contract'
import type { InputId, RoutedInput } from '@omne-harness/session-contract'
import { NOTIFICATION_INPUT_SOURCE } from './sources.ts'
import { unitText } from './text.ts'

export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** The owner of the origin of every input this member sends. It is in the log. */
export const UNIT_ORIGIN_OWNER = '@omne-harness/notification-session'
const RECORD = 'notification-unit'

/** What the origin of an input says of its unit: which unit, and how deep the turn it wakes stands. */
export type UnitOrigin = Readonly<{ unit: string; depth: number }>

export const unitRecord = ({ unit, depth }: UnitOrigin): string =>
  JSON.stringify([RECORD, 1, depth, unit])

function parsed(record: unknown): unknown {
  try {
    return JSON.parse(String(record))
  } catch {
    return null
  }
}

/** The unit an origin record names, or null when the record is not one of this member. */
export function unitOfRecord(record: unknown): UnitOrigin | null {
  const read = parsed(record)
  if (!Array.isArray(read) || read.length !== 4) return null
  const [family, version, depth, unit] = read as unknown[]
  const named = family === RECORD && version === 1 && typeof unit === 'string' && unit !== ''
  return named && Number.isInteger(depth) && (depth as number) >= 1
    ? { unit, depth: depth as number }
    : null
}

/** The input one unit is: a system reminder whose identities come from the input identity, so a unit sent again is the same input. */
export function unitInput(unit: DeliveryUnit, input: InputId): Ordinary {
  const id = createHash('sha256').update(`notification-session/1:message/${input}`).digest('hex')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text: unitText(unit),
      },
    ],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: {
      owner: UNIT_ORIGIN_OWNER,
      record: unitRecord({ unit: unit.id, depth: unit.depth }),
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: NOTIFICATION_INPUT_SOURCE,
  }
}
