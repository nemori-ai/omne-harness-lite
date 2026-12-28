// @module-tag slow
import { computerProtocol } from '@omne-harness/computer-protocol'
import { tenantCodec } from '@omne-harness/legal-identity'
import { revisionOf } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import { fixtureTenant } from '../../entry/support.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  historyOf,
  onReleaseTree,
  toolCallReferences,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { A, again, B, desktop, doing, doingAndHearing, open, round, WEB } from './support.ts'

const stranger = tenantCodec.encode(fixtureTenant('b'))
if (!stranger.ok) throw new Error('the tenant has no text')
const STRANGER = stranger.value
const REFUSED =
  'The tool call did not run: the person did not allow it this time. Do not make it again unless they ask: say what you wanted it for, or take another way.'
const setList = (tree: ReleaseTree, changes: readonly object[]) =>
  tree.cli([
    'setting',
    'set',
    '--independent',
    'computer/keep-out',
    'changes',
    '--value',
    JSON.stringify(changes),
  ])
async function keepOutOf({ port, home }: ReleaseTree, tenant: unknown): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/api/computer/v1/read-keep-out`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': `m-keep-out-${String(Date.now())}`,
      'omne-contract-revision': String(revisionOf(computerProtocol)),
    },
    body: JSON.stringify({ tenant }),
  })
  return response.json()
}
const slow = { tags: ['slow'], timeout: 480_000 }

describe(
  'Computer on the release tree, over a desktop that is played',
  { skip: process.platform !== 'darwin' },
  () => {
    it(
      'asks once for each application, and once for each website; what the person allowed for one holds for no other',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const listed = await round(tree, [{ command: 'apps', params: {} }])
          expect(listed.results[0]).toContain('Notes')

          const denied = await round(tree, [open('Notes')], 'deny-once')
          expect(denied.results).toEqual([REFUSED])
          expect(played.asked()).not.toContain('look key.notes')
          const allowed = await round(tree, [open('Notes')], 'allow-always')
          expect(allowed.card!.question).toMatchObject({
            kind: 'release',
            detail: { state: 'given' },
          })
          expect(allowed.results[0]).toMatch(/City.*Lisbon/su)
          expect((await round(tree, [open('Notes')])).results[0]).toContain('Lisbon')

          const site = await round(tree, [open('Surf', { kind: 'web' })], 'allow-always')
          expect(JSON.stringify(site.card!.question)).toContain(A)
          expect(site.results[0]).toContain(`Page of ${A}`)
          played.goTo(B)
          const moved = await round(tree, [open('Surf', { kind: 'web' })], 'allow-once', () =>
            played.goTo(A),
          )
          expect(JSON.stringify(moved.card!.question)).toContain(B)
          expect(moved.results[0]).toMatch(
            /^The tool call did not run: whether it is allowed could not be settled just now/u,
          )
          expect(moved.results[0]).not.toContain('Page of')
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'tells of an application on the list what to do instead, asking nobody, and the other calls of the batch go on',
      slow,
      async () => {
        const played = desktop()
        const exclusions = [WEB]
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped, exclusions } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, results } = await round(tree, [
            open('Surf', { kind: 'web' }),
            open('Surf'),
            open('Nobody'),
            { command: 'apps', params: {} },
            { tool: 'Files', command: 'list', params: { path: '.' } },
          ])
          expect(results).toHaveLength(5)
          expect(results[0]).toContain(WEB.words)
          expect(results[1]).toContain(WEB.words)
          expect(results[2]).toContain('there is no such application')
          expect(results[3]).toContain('Notes')
          expect(results[4]).toMatch(/^done\n/u)
          expect(await tree.cards({ sessionRef: session })).toEqual([])
          expect(played.asked().filter(ask => /^(look|picture|site)/u.test(ask))).toEqual([])

          await setList(tree, [{ change: 'let-in', key: 'opens:web-addresses', name: 'browsers' }])
          const web = open('Surf', { kind: 'web' })
          const letIn = await round(tree, [web], 'allow-once')
          expect(letIn.results[0]).toContain(`Page of ${A}`)
          await setList(tree, [])
          expect((await round(tree, [web])).results[0]).toContain(WEB.words)
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'leaves out of a picture of the screen what the person keeps to themselves, from the next action on: what they put on the list, and what they never allow',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const capture = { tool: 'Screen', command: 'capture', params: {} }
        const frames = () => played.asked().filter(ask => ask.startsWith('frame'))
        const exitCode = await onReleaseTree(options, async tree => {
          const whole = await round(tree, [capture], 'allow-always')
          expect(whole.results[0]).toMatch(/^done Screen capture .* taken_at=\S+$/u)
          expect(frames().at(-1)).toBe('frame key.notes key.paint key.surf')

          const change = { change: 'keep-out', key: 'key.notes', name: 'Notes' }
          expect((await setList(tree, [change])).status).toBe(0)
          const kept = await round(tree, [open('Notes'), capture])
          expect(kept.results[0]).toMatch(/^Computer open: a setting refused it\./u)
          expect(kept.results[1]).toMatch(/ windows_left_out=1$/u)
          expect(frames().at(-1)).toBe('frame key.paint key.surf')

          expect((await setList(tree, [])).status).toBe(0)
          const paint = await round(tree, [open('Paint')], 'deny-always')
          const surf = await round(tree, [open('Surf', { kind: 'web' })], 'deny-always')
          for (const { results } of [paint, surf])
            expect(results[0]).toContain('the person prohibited this capability')
          expect((await round(tree, [capture])).results[0]).toMatch(/ windows_left_out=2$/u)
          expect(frames().at(-1)).toBe('frame key.notes')
          expect(await keepOutOf(tree, savedTenant(tree.home))).toMatchObject({
            outcome: 'succeeded',
            body: {
              denied: expect.arrayContaining([
                { key: 'key.paint', name: 'Paint' },
                { key: 'key.surf', name: 'Surf', site: A },
              ]),
            },
          })
          expect(await keepOutOf(tree, STRANGER)).toEqual({ outcome: 'denied', body: {} })
          played.goTo(B)
          expect((await round(tree, [capture])).results[0]).toMatch(/ windows_left_out=1$/u)
          expect(frames().at(-1)).toBe('frame key.notes key.surf')
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'does the steps the person saw on the card, tells what came of each, and keeps the window for the session that acted',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const act = (window: string) => ({
          command: 'act',
          params: {
            app: 'Notes',
            window,
            steps: [
              { do: 'fill', on: `${window}:a`, text: 'Porto' },
              { do: 'click', on: `${window}:c` },
            ],
          },
        })
        const windowIn = (result: string | undefined) => /window=(w\S+)/u.exec(result ?? '')![1]!
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, results } = await round(tree, [open('Notes')], 'allow-once')
          const window = windowIn(results[0])
          const wrong = await again(tree, session, [
            { command: 'act', params: { app: 'Notes', window, steps: [{ do: 'fly' }] } },
          ])
          expect(wrong[1]).toContain('steps: step 1: do is one of click, fill, press')
          const did = await again(tree, session, [act(window)], {
            rounds: 3,
            reply(card) {
              expect(card).toMatchObject({ kind: 'release', detail: { state: 'given' } })
              const shown = JSON.stringify(card)
              expect(shown).toContain('在 text field \\"City\\" 里填：\\"Porto\\"')
              expect(shown).toContain('点 button \\"Save\\"')
              return 'allow-always'
            },
          })
          expect(did[2]).toMatch(
            /^done Computer act window=\S+ steps=2\nstep 1 done.*\nstep 2 done/u,
          )
          expect(did[2]).toContain('Saved')
          expect(played.asked().filter(ask => ask.startsWith('act'))).toEqual([
            'act key.notes type',
            'act key.notes click',
          ])

          const other = await round(tree, [open('Notes')])
          const theirs = await again(tree, other.session, [act(windowIn(other.results[0]))])
          expect(theirs[1]).toMatch(
            /^Computer act did not run: another session is at work in this window/u,
          )
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'is stopped by its call between two keys, and how far it came reaches the session',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'bypass-permissions',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, results } = await round(tree, [open('Notes')])
          const window = /window=(w\S+)/u.exec(results[0]!)![1]!
          const steps = ['HELD', 'never'].map(text => ({ do: 'fill', on: `${window}:a`, text }))
          const acting = again(tree, session, [
            { command: 'act', params: { app: 'Notes', window, steps } },
          ])
          await expect
            .poll(() => played.asked(), { timeout: 120_000 })
            .toContain('act key.notes type')
          const call = toolCallReferences(tree.storageRoot, 'Computer').at(-1)
          const args = ['calls', 'stop', '--session', session, '--call', String(call)]
          const stopped = await tree.cli(args)
          expect(stopped.status, stopped.stderr).toBe(0)
          await acting
          await expect
            .poll(async () => JSON.stringify(await historyOf(tree, session)), { timeout: 60_000 })
            .toMatch(/step 1 done.*step 2 not done.*it was cancelled/u)
          expect(played.asked().filter(ask => ask.startsWith('act'))).toHaveLength(1)
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'is stopped from the menu bar: the session hears it in the Run at work, nothing is asked or done until the person takes it off',
      slow,
      async () => {
        const played = desktop()
        const heard: string[] = []
        const options = {
          script: doingAndHearing(heard),
          permission: 'bypass-permissions',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, results } = await round(tree, [open('Notes')])
          expect(results[0]).toContain('window=')
          const window = /window=(w\S+)/u.exec(results[0]!)![1]!
          const fill = (text: string) => ({ do: 'fill', on: `${window}:a`, text })
          const act = (...texts: string[]) => ({
            command: 'act',
            params: { app: 'Notes', window, steps: texts.map(fill) },
          })
          const stopped = await again(tree, session, [
            act('STOPPED HERE', 'never'),
            // The Run is still at work when the word of the stop comes.
            { tool: 'Shell', command: 'execute', intent: 'wait', params: { script: 'sleep 8' } },
          ])
          expect(stopped[1]).toMatch(/^stopped Computer act .*\n(.*\n)*step 2 not done/u)
          expect(stopped[1]).toContain('only they can let it go on')
          const word = 'The person stopped everything you do in the applications'
          expect(heard.at(-1)!.split(word)).toHaveLength(2)
          const refused = await again(tree, session, [open('Notes'), act('never')], { rounds: 3 })
          for (const answer of refused.slice(-2))
            expect(answer).toMatch(
              /^Computer \S+ did not run: the person stopped everything on this desktop/u,
            )
          expect(await tree.cards({ sessionRef: session })).toEqual([])
          expect(played.asked().filter(ask => ask === 'act key.notes type')).toHaveLength(1)

          played.lift()
          await expect
            .poll(async () => (await round(tree, [open('Notes')])).results[0], { timeout: 120_000 })
            .toContain('City')
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'is used by a program from a window on to a step and its picture, under the same questions to the person',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'auto_permission',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const program = [
          'const at = { app: "Notes" }',
          'const { window, outline } = await Computer.open(at)',
          'const field = outline.find(each => each.name === "City").ref',
          'const steps = [{ do: "fill", on: field, text: "Porto" }]',
          'const did = await Computer.act({ ...at, window, steps, look: true })',
          'const { items } = await Computer.find({ ...at, window, query: "City" })',
          'return [did.steps[0].end, did.image.reference.mediaType, items[0].value].join(" ")',
        ].join('\n')
        const execute = {
          tool: 'Code',
          command: 'execute',
          intent: 'write the city',
          code: program,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { card, results } = await round(tree, [execute], 'allow-always')
          expect(JSON.stringify(card!.question)).toContain('Notes')
          expect(results[0]).toContain('done image/png Porto')
          expect(played.asked()).toContain('picture key.notes')
        })
        expect(exitCode).toBe(0)
      },
    )

    it(
      'gives a picture where there is no structure, and the call that names the wrong kind learns the right one',
      slow,
      async () => {
        const played = desktop()
        const options = {
          script: doing,
          permission: 'bypass-permissions',
          hostDevices: { computer: { helper: played.app, stopped: played.stopped } },
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { results } = await round(tree, [open('Paint'), open('Surf'), open('Notes')])
          expect(results[0]).toContain('reading=none')
          expect(results[1]).toContain('kind=web')
          expect(results[2]).toContain('[password]')
          expect(played.asked()).toContain('picture key.paint')
        })
        expect(exitCode).toBe(0)
      },
    )
  },
)

it('is not offered where no helper is configured, and says so', slow, async () => {
  const exitCode = await onReleaseTree(
    { script: doing, permission: 'bypass-permissions' },
    async tree => {
      const { results } = await round(tree, [open('Notes')])
      expect(results).toEqual([
        'Computer is not available now (dependency-unavailable:desktop.use). Continue without it.',
      ])
    },
  )
  expect(exitCode).toBe(0)
})
