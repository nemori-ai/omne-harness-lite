// @module-tag slow
import { describe, expect, it } from 'vitest'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  answerCard,
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  releaseDistribution,
  toolCallsThenText,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const ASK = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: 'Which day should the plants be watered?',
        description: 'Both days are free.',
        options: [
          { label: 'Friday', description: 'Before the weekend.' },
          { label: 'Saturday', description: 'On the weekend.' },
        ],
      },
    ],
  },
})

/** Every row of the release that belongs to notification: the domain, its access and each bridge to it. */
const NOTIFICATION_ROWS = (releaseDistribution() as { rows: readonly { id: string }[] }).rows
  .map(row => row.id)
  .filter(id => id.includes('notification'))

async function notificationProtocolStatus(tree: ReleaseTree): Promise<number> {
  const response = await fetch(
    `http://127.0.0.1:${String(tree.port)}/api/notification/v2/list-sources`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${savedLoginProof(tree.home)}`,
        'omne-message-id': 'm-removed',
      },
      body: JSON.stringify({ tenant: savedTenant(tree.home) }),
    },
  )
  return response.status
}

describe('notifications scene 7: notification is taken off while an agent waits on a card', () => {
  it(
    'the card still takes the answer in the session, and the agent goes on to the end of its Run',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(
        {
          script: toolCallsThenText(() => [{ id: 'call_ask', tool: 'Ask', arguments: ASK }]),
          permission: 'bypass-permissions',
          withoutRows: run => (run === 1 ? NOTIFICATION_ROWS : []),
        },
        [
          async tree => {
            expect(await notificationProtocolStatus(tree)).toBe(200)
            session = await tree.startSession('ask me which day')
            await pollUntil(
              'the card',
              () => tree.cards({ sessionRef: session, states: ['pending'] }),
              cards => cards.length === 1,
            )
          },
          async tree => {
            expect(
              tree.records
                .filter(record => record['kind'] === 'tree')
                .map(record => record['id'])
                .filter(id => NOTIFICATION_ROWS.includes(String(id))),
            ).toEqual([])
            expect(await notificationProtocolStatus(tree)).toBe(404)
            expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toHaveLength(1)
            await answerCard(tree, session, 'Friday')
            const entries = await pollUntil(
              'the Run to end',
              () => historyOf(tree, session),
              seen => seen.some(entry => entry.kind === 'run.terminal'),
            )
            expect(
              entries
                .filter(entry => entry.kind === 'run.terminal')
                .map(
                  entry =>
                    (entry.payload as { terminal?: { outcome?: unknown } }).terminal?.outcome,
                ),
            ).toEqual(['completed'])
            expect(toolResults(entries).join('\n')).toContain('Friday')
          },
        ],
      )
      expect(NOTIFICATION_ROWS).toContain('notification')
      expect(NOTIFICATION_ROWS).toContain('notification-session')
      expect(exits).toEqual([0, 0])
    },
  )
})
