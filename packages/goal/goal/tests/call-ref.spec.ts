import { describe, expect, it } from 'vitest'
import { callRef, callsMeant, readCallRef } from '@omne-harness/goal'

describe('the name of a tool call on a line of work', () => {
  it('carries the number of its session, and reads back whatever the id is', () => {
    for (const id of ['call_1', 's2:call_1', 'a:b', '', 'functions.Shell:0'])
      for (const segment of [1, 10])
        expect(readCallRef(callRef(segment, id))).toEqual({ segment, id })
  })

  it.each(['call_1', 's0:x', 's01:x', 's:x', 'S1:x', 'xs1:y'])(
    '%s is an id that stands alone',
    ref => expect(readCallRef(ref)).toBeNull(),
  )

  it('a citation means the call it names in full, or its id in the session that cites it', () => {
    expect(callsMeant('call_1', 3)).toEqual([{ segment: 3, id: 'call_1' }])
    expect(callsMeant('s1:call_1', 3)).toEqual([
      { segment: 1, id: 'call_1' },
      { segment: 3, id: 's1:call_1' },
    ])
  })
})
