// @module-tag slow
import { expect, it } from 'vitest'
import type { GatewayScript } from '../../../src/lab/model-gateway/gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'
import { count, DRAFT, reminders, WRITE } from './journey.ts'

/** Not the numbers the release ships. */
const POLICY = { reconcileIntervalMs: 1_000, limits: { againAfterMs: [300, 600, 900] } }
const THEIRS = {
  ...DRAFT,
  criteria: [...DRAFT.criteria, { statement: '我看过，写得清楚', evidence: { kind: 'person' } }],
}
const BROKE_OFF = 'The work of this session broke off before it was done.'

type Goal = Readonly<{
  state: { status: string; rounds: number; outcome: { kind: string } | null }
  gap: readonly { id: string; open: boolean; reader?: string }[]
}>

it(
  'a goal in a session somebody attends goes on by itself after its rounds failed, waits for the word that is theirs, and is achieved on it',
  { timeout: 300_000 },
  async () => {
    let asked = 0
    const works = toolCallsByRequest(request => (request.mentions(WRITE.id) ? [] : [WRITE]))
    const script: GatewayScript = request => {
      asked += 1
      const body = JSON.stringify({ error: { message: 'the scripted model is away', code: 400 } })
      return asked <= 2 ? { status: 400, contentType: 'application/json', body } : works(request)
    }
    await onReleaseTree(
      {
        script: answeringDecisions(script, () => ({ criterion: 'holds' })),
        permission: 'bypass-permissions',
        collaboration: 'co-work',
        extraHistoryKinds: ['message.system_reminder', 'run.terminal'],
        rowConfig: { goal: { policy: POLICY } },
      },
      async tree => {
        const made = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(made.status, made.stderr).toBe(0)
        const { session } = (JSON.parse(made.stdout) as { body: { session: string } }).body
        const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
        const { goal } = tree.clients
        const set = await goal['write-goal']({
          ...where,
          operation: 'op-goes-on',
          proposal: { kind: 'set', draft: treeOf(THEIRS) },
          words: null,
        } as never)
        expect(set).toMatchObject({ outcome: 'succeeded' })
        const read = async (): Promise<Goal | undefined> => {
          const answer = await goal['read-goal'](where as never)
          return (answer as unknown as { body?: { goal?: Goal } }).body?.goal
        }

        const waits = await pollUntil(
          'everything but their word to stand',
          async () => ({ goal: await read(), entries: await historyOf(tree, session) }),
          seen =>
            seen.goal?.gap.find(({ id }) => id === 'A1')?.open === false &&
            count(seen.entries, 'run.terminal') === 3,
        )
        expect(waits.goal?.state).toMatchObject({ status: 'active', rounds: 0 })
        const ends = waits.entries
          .filter(({ kind }) => kind === 'run.terminal')
          .map(({ payload }) => (payload['terminal'] as { outcome: string }).outcome)
        expect(ends).toEqual(['failed', 'failed', 'completed'])
        const said = reminders(waits.entries)
        expect(said.filter(text => text.includes(BROKE_OFF))).toHaveLength(2)
        expect(
          said.some(text => text.includes('我看过，写得清楚') && text.includes('等你看')),
        ).toBe(true)

        const attest = { ...where, generation: 1, criterion: 'A2', holds: true, note: null }
        const answer = await goal['attest-goal'](attest as never)
        expect(answer).toMatchObject({ outcome: 'succeeded' })
        const done = await read()
        expect(done?.state).toMatchObject({ status: 'settled', outcome: { kind: 'achieved' } })
        expect(done?.gap.find(({ id }) => id === 'A2')).toMatchObject({ reader: 'person' })
        expect(count(await historyOf(tree, session), 'run.started')).toBe(3)
      },
    )
  },
)
