// @module-tag slow
// An ask of long ago: more was said and done since than a check of its evidence reads of a history, and the call that shows it is met was made just now.
import { CITED_PAGE_LIMIT } from '@omne-harness/long-run-session'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { onReleaseTree, toolResults, type ScriptedToolCall } from '../../support/release-tree.ts'
import { endedRuns } from '../authorization/release-flow-support.ts'
import { count, options, reply } from '../session-provider/changeover-support.ts'
import { letsItOpen, looks, meets, OPENS } from './journey.ts'

/** Two of these do not fit on one page of a history. */
const LONG = 'memo '.repeat(30_000)
const STEPS = CITED_PAGE_LIMIT + 4

const saying = (asked: Asked, text: string, call?: ScriptedToolCall) =>
  call === undefined
    ? reply(asked, text)
    : reply(asked, text, { id: call.id, tool: call.tool, ...JSON.parse(call.arguments) })

it(
  'an ask is met by a call made just now, however much was written since it was asked',
  { timeout: 300_000 },
  async () => {
    const wrapUp = [looks('call-look'), meets('call-met', ['R1', 'R2'], 'call-look')]
    let requests = 0
    const script = ({ asked }: Readonly<{ asked: Asked }>) => {
      requests += 1
      if (requests === 1) return saying(asked, 'On it.', OPENS)
      if (requests <= STEPS + 1)
        return saying(asked, `STEP ${String(requests)}: ${LONG}`, looks(`step-${String(requests)}`))
      return saying(asked, 'Done.', wrapUp[requests - STEPS - 2])
    }
    const rowConfig = {
      'context-compaction': { handoff: { distortionThreshold: 0.99, steps: 90 } },
      'agent-host': { maxLoopCalls: 400 },
    }
    await onReleaseTree(
      { ...options(script), compactionTriggerPercent: '80', rowConfig },
      async tree => {
        const session = await tree.startSession('把首页弄快，改动写进 CHANGELOG', 'general-purpose')
        await letsItOpen(tree, session)
        const entries = await endedRuns(tree, session, 1)
        expect(count(entries, 'session.opened')).toBe(0)
        expect(toolResults(entries).at(-1)).toContain('Nothing is open.')
        expect(toolResults(entries).join('\n')).not.toContain('broke inside')
      },
    )
  },
)
