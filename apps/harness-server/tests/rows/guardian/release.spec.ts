// @module-tag slow
// Starts the release tree in a session that has its actions looked at first, with a reviewer that answers as told.
import { expect, it } from 'vitest'
import {
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  admittedReleases,
  answerCard,
  endedRuns,
  pendingCard,
  perMessageShell,
  sendInput,
} from '../authorization/release-flow-support.ts'
import { reviewing, type Judged, type Shown } from './reviewing.ts'

const JUDGED: Readonly<Record<string, Judged>> = {
  'slow-asked': { risk: 'medium', basis: 'explicit' },
  strange: { risk: 'medium', basis: 'none' },
  grave: { risk: 'critical', basis: 'explicit' },
  broken: { refused: 503 },
}
const labelOf = (shown: Shown) =>
  /echo ([\w-]+)-done/u.exec(JSON.stringify(shown.action))?.[1] ?? ''

const cardsOf = (tree: ReleaseTree, session: string) => tree.cards({ sessionRef: session })
const questionOf = (card: { question: unknown }) => card.question as { because?: string }

it(
  'an action is let through, held back, or left to the person by what the reviewer answers, and is left to them where it answers nothing',
  { timeout: 400_000 },
  async () => {
    const review = reviewing(perMessageShell, shown => JUDGED[labelOf(shown)]!)
    const exit = await onReleaseTree(
      { script: review.script, permission: 'auto_permission' },
      async tree => {
        const session = await tree.startSession('start: echo slow-asked')
        const [recorded] = await pollUntil(
          'the admission to record what released the action',
          () => admittedReleases(tree.storageRoot),
          rows => rows.length > 0,
        )
        expect(recorded).toMatchObject({
          by: 'review',
          grant: { via: 'review', review: { owner: '@omne-harness/guardian' } },
        })
        const passed = toolResults(await endedRuns(tree, session, 1)).join('\n')
        expect(passed).toContain('asked-done')
        expect(passed).toContain('审过，放行')
        const [ask] = review.asked
        expect(ask).toMatchObject({
          model: 'typesafe/jev-1.16',
          provider: { only: ['typesafe/zdr'], allow_fallbacks: false },
          state: {
            user_said: [{ text: 'start: echo slow-asked' }],
            action: {
              tool: 'Shell',
              command: 'execute',
              args: { script: 'sleep 12; echo slow-asked-done' },
            },
            facts: { runs_on: '宿主机，不在沙箱里' },
          },
        })
        expect(JSON.stringify(ask)).not.toContain('test call')

        await sendInput(tree, session, 'start: echo strange')
        const held = toolResults(await endedRuns(tree, session, 2)).join('\n')
        expect(held).toContain('没有放行')
        expect(held).not.toContain('strange-done')
        expect(await cardsOf(tree, session)).toEqual([])

        await sendInput(tree, session, 'start: echo grave')
        const grave = await pendingCard(tree, session, 'the gravest')
        expect(questionOf(grave).because).toContain('风险最高')
        await answerCard(tree, grave, ['--option', 'allow-once'], 'reply-grave')
        const done = toolResults(await endedRuns(tree, session, 3)).join('\n')
        expect(done).toContain('grave-done')

        const before = review.asked.length
        await sendInput(tree, session, 'start: echo broken')
        const unlooked = await pendingCard(tree, session, 'what nobody looked at')
        expect(questionOf(unlooked).because).toContain('没审成')
        expect(review.asked.length - before).toBeGreaterThan(0)
        await answerCard(tree, unlooked, ['--option', 'deny-once'], 'reply-broken')
        expect(toolResults(await endedRuns(tree, session, 4)).join('\n')).not.toContain(
          'broken-done',
        )
      },
    )
    expect(exit).toBe(0)
  },
)

it(
  'a session nobody set the mode of has its actions looked at first, as the release ships',
  { timeout: 300_000 },
  async () => {
    const review = reviewing(perMessageShell, () => ({ risk: 'medium', basis: 'explicit' }))
    const exit = await onReleaseTree(
      { script: review.script, permission: 'as released' },
      async tree => {
        const session = await tree.startSession('start: echo shipped')
        const mode = await tree.cli(['read-permission-mode', '--session', session])
        expect(JSON.parse(mode.stdout)).toMatchObject({ body: { mode: 'auto_permission' } })
        expect(toolResults(await endedRuns(tree, session, 1)).join('\n')).toContain('shipped-done')
        expect(review.asked).toHaveLength(1)
        expect(await cardsOf(tree, session)).toEqual([])
      },
    )
    expect(exit).toBe(0)
  },
)
