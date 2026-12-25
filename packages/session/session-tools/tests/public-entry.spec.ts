import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-tools')

it('exposes the tool module, its author, the read port and the command contracts', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'SEARCHABLE_KINDS',
      'attachSessions',
      'createSessionsAuthor',
      'sessionsAdoption',
      'sessionsCommandNames',
      'sessionsContract',
      'sessionsOf',
      'sessionsParameterCodec',
      'sessionsToolModule',
    ].sort(),
  )
})
