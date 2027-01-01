// @module-tag slow
// A book opened days into the work: what was said before it is read whole and named before it counts as seen to.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolResults } from '../../support/release-tree.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { toldBy } from '../session-provider/changeover-support.ts'
import { agentThat, ASKED_FIRST, FAST, records, shows } from './journey.ts'

const RULE = '没叫你动手就先别动手'
const LONG = `看看首页为什么慢。\n${'把慢的地方都列出来，'.repeat(40)}${RULE}`

it(
  'what was said before the book is not seen to by a record of what is new: it is read, then named',
  { timeout: 240_000 },
  async () => {
    const { requests, script } = agentThat([
      [],
      [],
      [records('call-new', { words: 'new', asks: [FAST] })],
      [],
      [shows('call-read', { words: ['W1'] })],
      [
        records('call-older', { words: ['W1'], rules: [RULE] }),
        records('call-drop', { words: [], next: [{ ask: 'R1', says: '等他说动手' }] }),
      ],
      [],
      [],
      [],
      [],
    ])
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const session = await tree.startSession(LONG, 'general-purpose')
      await endedRuns(tree, session, 1)
      await sendInput(tree, session, '图片先换成小的')
      await endedRuns(tree, session, 2)
      const where = {
        tenant: tenantOf(savedTenant(tree.home)),
        session: sessionRef(session),
      }
      const opened = await tree.clients.longRun['open-line']({ ...where, operation: 'op-1' })
      expect(opened.outcome).toBe('succeeded')

      await sendInput(tree, session, '下一处')
      const entries = await endedRuns(tree, session, 3)
      const told = toldBy(requests[2], 'long-run.open') as { words: string[]; do: string }
      expect(told.words).toEqual(['W2 图片先换成小的', 'W3 下一处'])
      expect(told.do).toMatch(/^W1, said before this book was opened/u)
      const results = toolResults(entries).join('\n')
      expect(results).toContain('1 without an outcome (W1)')
      expect(JSON.stringify(requests[4])).toContain(ASKED_FIRST)
      expect(results).toContain(RULE)

      const read = await tree.clients.longRun['read-line'](where)
      if (read.outcome !== 'succeeded') throw new Error(read.outcome)
      expect(read.body.line).toMatchObject({ items: [], rules: [{ id: 'R2', says: RULE }] })
    })
  },
)
