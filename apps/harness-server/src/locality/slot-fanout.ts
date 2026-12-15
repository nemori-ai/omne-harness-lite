import type { Asked } from './types.ts'

export async function findAcrossSlots<R>(
  slots: readonly string[],
  selfSlot: string | undefined,
  askSlot: (slot: string) => Promise<Asked<R>>,
): Promise<Asked<R>> {
  const targetSlots = slots.length > 0 ? slots : selfSlot === undefined ? [] : [selfSlot]
  if (targetSlots.length === 0) return { kind: 'absent' }

  if (selfSlot !== undefined && targetSlots.includes(selfSlot)) {
    const local = await askSlot(selfSlot)
    if (local.kind === 'answered') return local
    const others = targetSlots.filter(slot => slot !== selfSlot)
    if (others.length === 0) return local
    const replies = [local, ...(await Promise.all(others.map(askSlot)))]
    return firstFoundOrUncertainty(replies)
  }

  const replies = await Promise.all(targetSlots.map(askSlot))
  return firstFoundOrUncertainty(replies)
}

function firstFoundOrUncertainty<R>(replies: readonly Asked<R>[]): Asked<R> {
  for (const reply of replies) {
    if (reply.kind === 'answered') return reply
  }
  for (const reply of replies) {
    if (reply.kind === 'unavailable') return reply
  }
  for (const reply of replies) {
    if (reply.kind === 'unknown') return reply
  }
  return { kind: 'absent' }
}

/** Collecting never answers absent: a slot that has nothing adds nothing to what the others have. */
export type Collected<R> = Exclude<Asked<readonly R[]>, Readonly<{ kind: 'absent' }>>

export async function collectAcrossSlots<R>(
  slots: readonly string[],
  selfSlot: string | undefined,
  askSlot: (slot: string) => Promise<Asked<R>>,
): Promise<Collected<R>> {
  const targetSlots = slots.length > 0 ? slots : selfSlot === undefined ? [] : [selfSlot]
  if (targetSlots.length === 0) return { kind: 'answered', answer: [] }
  const replies = await Promise.all(targetSlots.map(askSlot))
  const items: R[] = []
  for (const reply of replies) {
    switch (reply.kind) {
      case 'answered':
        items.push(reply.answer)
        break
      case 'absent':
        break
      case 'unavailable':
      case 'unknown':
        return reply
    }
  }
  return { kind: 'answered', answer: items }
}
