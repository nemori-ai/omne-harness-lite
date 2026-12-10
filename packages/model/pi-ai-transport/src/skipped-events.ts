import type { TransportFact } from '@omne-harness/model-contract/provider'

// Suppliers add event types as they ship models and ask clients to go on without unknown ones.
// Output items and content parts stay strictly read: a reasoning state carries them back.
const EVENT_TYPE = /^[a-z][a-z0-9_.]{0,127}$/

export function isEventType(type: string): boolean {
  return EVENT_TYPE.test(type)
}

/** The diagnostic for an event type the engine went on without, once in a send. */
export function skippedEvent(seen: Set<string>, type: string): readonly TransportFact[] {
  if (seen.has(type)) return []
  seen.add(type)
  return [{ kind: 'diagnostic', value: { kind: 'event-skipped', type } }]
}
