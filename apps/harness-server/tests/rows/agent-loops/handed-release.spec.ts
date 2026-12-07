// @module-tag slow
// Starts the release tree: a session created with a graph handed in runs that graph, read back by its digest (C304).
import { describe, expect, it } from 'vitest'
import type { SessionId } from '@omne-harness/session-contract'
import { loopGraphDigest } from '@omne-harness/session-contract'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { MEMBER_INPUT_SOURCE } from '@omne-harness/session-access'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { contextInitialization } from '../../../src/assembly/session-context-initialization.ts'
import { sessionWorkReaderOf } from '../../../src/entry/tool-requests.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { plannedModel } from '../../support/planned-calls.ts'
import { historyOf, onReleaseTree, pollUntil, textsOf } from '../../support/release-tree.ts'

type Graph = Parameters<typeof loopGraphDigest>[0]
const GRAPH: Graph = JSON.parse(
  JSON.stringify({
    start: 'take',
    vars: { said: null },
    nodes: {
      take: {
        kind: 'take',
        exits: { taken: { to: 'end', set: { said: 'answer.inputs[0].text' } } },
      },
      end: {
        kind: 'finish',
        reply: '"the handed graph heard: " + said',
        exits: { vetoed: { to: 'end', back: 'budget' } },
      },
    },
  }),
)

describe('a graph handed in with a session on the release tree', () => {
  it(
    'is kept by its digest, read back when the round opens, and is the loop the round runs',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: plannedModel }, async tree => {
        const login = await loginAccess(tree)
        const plain = await tree.cli(['create-session', '--definition', 'coding'])
        expect(plain.status, plain.stderr).toBe(0)
        const made = JSON.parse(plain.stdout) as { body: Record<string, unknown> }
        const from = String(made.body['session']) as SessionId
        const read = await sessionWorkReaderOf(tree.scope)({ ...login, session: from })
        if (read === undefined || !('ok' in read)) throw new Error(JSON.stringify(read))
        const intake = tree.scope
          .intercept(sessionKey, { caller: 'intake' })
          .get(sessionKey, false) as SessionService
        const digest = loopGraphDigest(GRAPH)
        const basis = { owner: 'test', record: 'handed', revision: '1', digest: 'test:handed' }
        const session = `${from.slice(0, -4)}0000` as SessionId
        const asked = tree.modelAuthorizations().length
        const request = {
          ...login,
          session,
          operation: operationId('create-handed-graph'),
          creation: { ...read.ok.creation, initialLoop: { digest, basis } },
        }
        const { initialization } = contextInitialization(request)
        const created = await intake.management.create({
          ...request,
          creation: { ...request.creation, initialization },
          loopGraph: GRAPH,
        })
        expect(created, JSON.stringify(created)).toHaveProperty('ok')
        const sent = await intake.work.accept({
          ...login,
          session,
          operation: operationId('accept-handed-1'),
          value: {
            ...ordinaryInput('handed-1', 'run what you were handed'),
            source: MEMBER_INPUT_SOURCE.name,
          },
        })
        expect(sent, JSON.stringify(sent)).toHaveProperty('ok')

        const entries = await pollUntil(
          'the handed graph run to end',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        const ended = entries.find(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ended?.payload)).toContain('"completed"')
        const reply = entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual([
          'the handed graph heard: run what you were handed',
        ])
        expect(tree.modelAuthorizations()).toHaveLength(asked)
        const { tenant } = login
        const selected = await tree.clients.session['read-loop-selection']({ tenant, session })
        expect(selected).toMatchObject({ outcome: 'succeeded', body: { loop: digest } })
      })
      expect(exitCode).toBe(0)
    },
  )
})
