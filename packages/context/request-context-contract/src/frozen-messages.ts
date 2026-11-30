import type { Message } from '@omne-harness/message'

const frozen = new WeakSet<object>()

function freezeTree(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return
  for (const child of Object.values(value)) freezeTree(child)
  Object.freeze(value)
}

/** Freezes a message all the way down and remembers it: what is derived from it may be kept by the object. */
export function freezeMessage<T extends Message>(message: T): T {
  if (frozen.has(message)) return message
  freezeTree(message)
  frozen.add(message)
  return message
}

export const isFrozenMessage = (message: Message): boolean => frozen.has(message)
