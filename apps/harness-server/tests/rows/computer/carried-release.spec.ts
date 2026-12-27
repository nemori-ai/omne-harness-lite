// @module-tag slow
// Starts the release tree over a desktop that is played, has a person allow an application for one session, and dispatches
// from there: what the new session may do on that permission is what the dispatching one may do itself at that moment.
import { expect, it } from 'vitest'
import { onReleaseTree, pollUntil, toolResults, historyOf } from '../../support/release-tree.ts'
import { registryAs, settled, settledWhen } from '../dispatch/release-support.ts'
import { desktop, doingAsTold, open, round } from './support.ts'

const NOTES = { tool: 'Computer', ...open('Notes') }
const PAINT = { tool: 'Computer', ...open('Paint') }
const NOBODY = /no person can be asked here/u

const dispatch = (instruction: string, allow?: readonly object[]) => ({
  tool: 'Agents',
  command: 'dispatch',
  intent: 'have it looked at',
  params: { mode: 'delegate', agent: 'coding', instruction, ...(allow && { allow }) },
})
/** Told to open them the way an agent does that does not keep the tool at hand. */
const opens = (...apps: readonly string[]) =>
  `DO ${JSON.stringify(
    apps.map(app => ({
      tool: 'Tools',
      command: 'execute',
      intent: 'look at it',
      params: { name: 'Computer', command: 'open', arguments: { app } },
    })),
  )}`

it(
  'a dispatched session uses an application on the permission of its dispatcher, only the one named, and only while that one may',
  { tags: ['slow'], timeout: 300_000, skip: process.platform !== 'darwin' },
  async () => {
    const played = desktop()
    const options = {
      script: doingAsTold,
      permission: 'auto_permission',
      extraHistoryKinds: ['message.system_reminder'],
      hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
    }
    const exitCode = await onReleaseTree(options, async tree => {
      const { session: parent, results } = await round(tree, [open('Notes')], 'allow-session')
      expect(results[0]).toContain('Lisbon')
      const registry = await registryAs(tree, parent)
      const newest = async (count: number) => {
        const made = await pollUntil('the dispatch', registry.made, all => all.length === count)
        return made.at(-1)!
      }
      const did = async (session: string, runs = 1) => {
        await settled(tree, session, runs)
        return toolResults(await historyOf(tree, session))
      }

      const tells = async (...calls: readonly object[]) => {
        const text = `DO ${JSON.stringify(calls)}`
        const sent = await tree.cli(['send-input', '--session', parent, '--text', text])
        expect(sent.status, sent.stderr).toBe(0)
      }

      await tells(dispatch(opens('Notes', 'Paint'), [NOTES]))
      const named = await newest(1)
      expect(named.allow).toMatchObject([{ target: 'key.notes' }])
      const both = await did(named.session)
      expect(both.join('\n'), 'what was named').toContain('Lisbon')
      expect(
        both.filter(each => NOBODY.test(each)),
        'what was not',
      ).toHaveLength(1)
      expect(await tree.cards({ sessionRef: named.session })).toEqual([])

      const held = await registry.delivered(named.id)
      expect(held.state).toBe('reported')
      await tells(dispatch(opens('Paint'), [PAINT]))
      const refusal = /allow: only what you may do unasked yourself.*Paint/su
      await settledWhen(tree, parent, 'the refusal', ({ results: all, outcomes }) =>
        refusal.test(`${all}\n${outcomes}`),
      )
      expect(await registry.made()).toHaveLength(1)

      await tells(dispatch(opens('Notes')))
      const plain = await newest(2)
      expect((await did(plain.session))[0], 'nothing was named').toMatch(NOBODY)

      // What was allowed for the session rests on the settings of then: the dispatcher itself would be asked again now.
      expect((await round(tree, [open('Paint')], 'allow-always')).results).toHaveLength(1)
      const asked = { to: named.session, text: opens('Notes'), id: 'once-more' }
      expect(await registry.dispatching.message(registry.ctx, asked)).toMatchObject({
        kind: 'done',
      })
      expect((await did(named.session, 2)).at(-1), 'the dispatcher may no more').toMatch(NOBODY)
    })
    expect(exitCode).toBe(0)
  },
)
