// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { onReleaseTree, toolResults } from '../../support/release-tree.ts'
import {
  BATON,
  FIRST,
  options,
  outcomesOf,
  PADDING,
  reply,
  settled,
  toldBy,
} from './changeover-support.ts'

const FOUND = 'the slow step is COPPER-KETTLE'

type Item = Readonly<{ session: string; session_number: number; kind: string; position: string }>
const itemsOf = (answer: string): readonly Item[] =>
  JSON.parse(answer.slice(answer.indexOf('\n[') + 1).split('\n')[0]!) as Item[]

/** The agent says what it found, fills its context until its session hands off, and looks back by what it is told of the sessions before. */
function agentScript() {
  const before: Asked[] = []
  const after: Asked[] = []
  const script: GatewayScript = ({ asked }) => {
    if (!asked.mentions(BATON)) {
      before.push(asked)
      const at = String(before.length)
      if (before.length > 90) throw new Error('the long conversation did not hand off')
      const step = { id: `step_${at}`, tool: 'Ask', command: 'unknown-command', params: {} }
      return reply(asked, before.length === 1 ? FOUND : `STEP ${at}: ${PADDING}`, step)
    }
    after.push(asked)
    const { conversation } = toldBy(after[0], 'session.lineage') as { conversation: string }
    const search = { exact: 'COPPER-KETTLE', kinds: ['message.assistant'] }
    const [opened] = after.length === 4 ? itemsOf(asked.by('tool').at(-1)!.text) : []
    const read = { session: conversation, session_number: 2 }
    const looks = [
      { command: 'search', params: { ...search, sessions: [conversation], session_number: 1 } },
      { command: 'search', params: { ...search, sessions: [conversation], session_number: 2 } },
      { command: 'read', params: read },
      { command: 'read', params: { ...read, after: opened?.position } },
      { command: 'read', params: { ...read, session_number: 3 } },
    ]
    const look = looks[after.length - 1]
    if (look === undefined) return reply(asked, 'I know it again.')
    return reply(asked, 'I look back.', {
      ...look,
      id: `look_${String(after.length)}`,
      tool: 'Sessions',
    })
  }
  return script
}

it(
  'the next session finds what was said in an earlier one, by the conversation and the number it is told (C8)',
  { timeout: 480_000 },
  async () => {
    const script = agentScript()
    await onReleaseTree(options(script), async tree => {
      const session = await tree.startSession(FIRST)
      const entries = await settled(tree, session, 2)
      expect(outcomesOf(entries)).toEqual(['handed-off', 'completed'])
      // Read where they were written down: the model may have them folded before it has made all five calls.
      const [first = '', second = '', begins = '', goesOn = '', none = ''] =
        toolResults(entries).slice(-5)
      expect(itemsOf(first)).toMatchObject([
        {
          session,
          session_number: 1,
          kind: 'message.assistant',
          text: expect.stringContaining('COPPER-KETTLE'),
        },
      ])
      expect(itemsOf(second).filter(({ session_number }) => session_number !== 2)).toEqual([])
      expect(itemsOf(begins)[0]).toMatchObject({
        session,
        session_number: 2,
        kind: 'session.opened',
      })
      expect(goesOn).toMatch(/^done Sessions read session=\S+ entries=[1-9]/u)
      expect(none).toContain('session_number: the work thread has no such session')
    })
  },
)
