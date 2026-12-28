// @module-tag slow
import { expect, it } from 'vitest'
import { dispatchHolder } from '../../../src/rows/dispatch/holder.ts'
import { plannedModel } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'

const GRANTED_FOR_MS = 45_000

it(
  'once dispatch may not ask of sessions any more, work whose session is there comes to its report, and work that has none fails at once',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    let endsAtMs = 0
    const options = {
      script: plannedModel,
      permission: 'bypass-permissions',
      rowConfigAt: () => {
        endsAtMs = Date.now() + GRANTED_FOR_MS
        const expiresAt = new Date(endsAtMs).toISOString()
        return {
          authorization: { maintenanceGrants: { 'maintenance-grant/dispatch': { expiresAt } } },
        }
      },
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const parent = await tree.startSession('Say hello.')
      await settled(tree, parent)
      const { dispatching, ctx, shown } = await registryAs(tree, parent)
      const ask = async (call: string) => {
        const asked = { mode: 'delegate', agent: 'coding', instruction: 'Say one word.', call }
        return dispatching.dispatch(ctx, asked as never)
      }
      const holder = dispatchHolder(tree.scope)
      const real = holder.sessions!
      holder.sessions = {
        ...real,
        async create(...creation) {
          await real.create(...creation)
          return { kind: 'unknown' }
        },
      }
      const lost = await ask('lost')
      if (lost.kind !== 'done') throw new Error(JSON.stringify(lost))
      expect([lost.value.state, Date.now() < endsAtMs]).toEqual(['accepted', true])
      await pollUntil(
        'the grant to end',
        async () => Date.now(),
        now => now > endsAtMs + 500,
      )
      holder.sessions = real

      expect(await ask('late')).toMatchObject({
        value: { state: 'failed', failure: { cause: 'session-not-created', detail: 'denied' } },
      })
      const ended = await pollUntil(
        'the work whose session was made to come to its end',
        () => shown(lost.value.id),
        ({ state }) => state !== 'accepted' && state !== 'started',
      )
      expect(ended).toMatchObject({ state: 'reported', report: { origin: 'final-reply' } })
    })
    expect(exitCode).toBe(0)
  },
)
