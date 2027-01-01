// @module-tag slow
// A call in the background that an archive took in: undoing the archive and a restart leave it as it ended.
import { expect, it } from 'vitest'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { count, reminders } from '../goal/journey.ts'

const ASKED = 'watch in the background'
const WATCH = {
  id: 'call-watch',
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'watch',
    params: { script: 'sleep 90', run_in_background: true },
  }),
}
const options = {
  script: toolCallsByRequest(asked =>
    asked.mentions(ASKED) && !asked.mentions(WATCH.id) ? [WATCH] : [],
  ),
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder', 'call.backgrounded', 'call.background-settled'],
}

const entriesOf = async (tree: ReleaseTree, session: string, kind: string) =>
  (await historyOf(tree, session)).filter(entry => entry.kind === kind)

async function done(tree: ReleaseTree, args: readonly string[]): Promise<void> {
  const answer = await tree.cli([...args])
  expect(answer.status, answer.stderr).toBe(0)
}

it('is read as withdrawn, and never comes back as an input', { timeout: 180_000 }, async () => {
  let session = ''
  let settled: unknown
  const exitCodes = await onReleaseTreeRuns(options, [
    async tree => {
      session = await tree.startSession(ASKED)
      await pollUntil(
        'the call to go to the background and its turn to end',
        () => historyOf(tree, session),
        entries =>
          count(entries, 'call.backgrounded') === 1 && count(entries, 'run.terminal') === 1,
      )
      await done(tree, ['archive-session', '--session', session])
      await done(tree, ['unarchive-session', '--session', session])
      const [entry] = await pollUntil(
        'the call to end',
        () => entriesOf(tree, session, 'call.background-settled'),
        found => found.length === 1,
      )
      settled = entry?.payload
      expect(settled).toMatchObject({ disposition: { kind: 'kept', reason: 'archived' } })
    },
    async tree => {
      const entries = await historyOf(tree, session)
      expect(
        entries.filter(entry => entry.kind === 'call.background-settled').map(item => item.payload),
      ).toEqual([settled])
      expect(reminders(entries).filter(text => text.includes('background call'))).toEqual([])
      expect(count(entries, 'run.started')).toBe(1)
    },
  ])
  expect(exitCodes).toEqual([0, 0])
})
