import { describe, expect, it } from 'vitest'
import { sessionDock, type SessionSubject } from '../src/points.ts'

/** Writes a subject the way the page's slot does, and reads it back the way a contributed item gets it. */
function roundTrip(subject: SessionSubject): unknown {
  const written = sessionDock.slot(
    { arranged: (_name: string, text: string) => text } as never,
    subject,
    (() => null) as never,
  ) as unknown as string
  let read: unknown
  sessionDock.contribute(
    {
      contribute: (_slot: string, item: { render(input: object): unknown }) =>
        item.render({ scope: 't', subject: written }),
    } as never,
    { id: 'probe', order: 0, render: ({ subject: got }) => ((read = got), null) },
  )
  return [written, read]
}

describe('the subject of the dock', () => {
  it('carries the session, and the count of cards waiting for the person when there are any', () => {
    expect(roundTrip({ session: 'a'.repeat(64) })).toEqual([
      'a'.repeat(64),
      { session: 'a'.repeat(64) },
    ])
    expect(roundTrip({ session: 'a'.repeat(64), waiting: 2 })).toEqual([
      `${'a'.repeat(64)}#2`,
      { session: 'a'.repeat(64), waiting: 2 },
    ])
  })
})
