import { expect, it } from 'vitest'
import type { PlaceAttempt, PlaceChanges } from '../src/model/place-change.ts'
import type { PlaceMemory } from '../src/model/place-memory.ts'
import { pointingPorts } from '../src/model/pointing-ports.ts'
import type { WorkspaceSelectionStore } from '../src/model/workspace-selection.ts'

const AT = { tenant: 'tenant', session: 'ses_a' }
const SITE = { workspace: 'ws_2', instance: 'in_2' }

function world(isAtOnce: boolean) {
  let attempt: PlaceAttempt = { kind: 'idle' }
  let places: { at: typeof SITE }[] = []
  const listeners = new Set<() => void>()
  const picked: unknown[] = []
  const go = (next: Partial<PlaceAttempt> & { kind: PlaceAttempt['kind'] }) => {
    attempt = next as PlaceAttempt
    for (const listener of Array.from(listeners)) listener()
  }
  const changes = {
    pick: async (...asked: unknown[]) => {
      picked.push(asked)
      if (!isAtOnce) attempt = { kind: 'asking' } as PlaceAttempt
      return isAtOnce
    },
    read: () => attempt,
    subscribe: (_: unknown, listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  } as unknown as PlaceChanges
  const store = {
    here: () => ({ kind: 'read', here: { places } }),
  } as unknown as WorkspaceSelectionStore
  const recent = [
    '["ws_1","in_1"]',
    '["drb_1"]',
    'none',
    ...'abcdef'.split('').map(a => `["${a}","i"]`),
  ]
  const memory = { read: () => ({ last: null, recent }) } as unknown as PlaceMemory
  const nobody = { get: () => undefined, subscribe: () => () => undefined }
  const ports = pointingPorts({ changes, store, memory }, nobody, {} as never, () => undefined, {
    open: async () => 'cannot',
    copy: async () => null,
  })
  return { ports, picked, go, listeners, attach: () => (places = [{ at: SITE }]) }
}

it('attaches as every other way of attaching does', async () => {
  const w = world(true)
  expect(await w.ports.attach(AT, SITE, 'docs-site')).toBe(true)
  expect(w.picked).toEqual([
    [AT, { kind: 'place', resource: { kind: 'workspace', ...SITE }, name: 'docs-site' }, 'attach'],
  ])
})

it('waits while the person is asked which way, and is attached only when it stands there', async () => {
  const w = world(false)
  const attached = w.ports.attach(AT, SITE, 'docs-site')
  await Promise.resolve()
  w.go({ kind: 'going' })
  w.attach()
  w.go({ kind: 'idle' })
  expect(await attached).toBe(true)
  const left = world(false)
  const kept = left.ports.attach(AT, SITE, 'docs-site')
  await Promise.resolve()
  left.go({ kind: 'idle' })
  expect([await kept, left.listeners.size]).toEqual([false, 0])
})

it('tells the five workspaces used last, and no DRB', () => {
  expect(
    world(true)
      .ports.used('tenant')
      .map(({ workspace }) => workspace),
  ).toEqual(['ws_1', 'a', 'b', 'c', 'd'])
})
