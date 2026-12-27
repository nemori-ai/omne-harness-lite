// @module-tag slow
// An agent steers what its copy does, and whoever watches takes a landing out of the source again: on the release tree with a scripted model.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, command, plan, plannedStep, type PlannedCall } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import { settledWhen } from '../dispatch/release-support.ts'
import { dispatcherIn, edit, newBase, read, registered, report, shopIn, textAt } from './lines.ts'

const STEP = '$step'
/** The planned model, which names the last step it was shown where a plan leaves that open. */
const model = toolCallsByRequest(asked => {
  const shown = asked
    .by('tool')
    .flatMap(({ text }) => [...text.matchAll(/"to":"([\w-]+)"/gu)].map(([, step]) => step!))
  return plannedStep(asked).map(call => ({
    ...call,
    arguments: call.arguments.replace(STEP, shown.at(-1) ?? STEP),
  }))
})
const OPTIONS = {
  script: model,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const
const copies = (name: string, params: Record<string, unknown> = {}) =>
  command('IsolatedCopies', name, params)
const TAKEN_OUT = 'What landed in the source was changed: '
const FILE = 'src/total.ts'

it(
  'what its agent puts off stays out of the source, goes back to a step, lands later, and is taken out and brought in again, each told to one session',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { [FILE]: 'price\n' })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const shop = await registered(tree, root)
      const { begun, ended, parent } = await dispatcherIn(tree, shop)
      const client = savedClients(tree.port, tree.home).workspace
      const at = { tenant: tenantOf(savedTenant(tree.home)), workspace: shop.workspace }

      const { id, session } = await begun('fee', [
        [read(FILE)],
        [edit(FILE, 'price', 'price + fee')],
        [copies('put_off', { reason: 'waits for the interface' })],
        [report('half of it is done')],
      ])
      const end = await ended(id)
      expect(end).toMatchObject({
        state: 'reported',
        landing: { kind: 'put-off', reason: 'waits for the interface' },
      })
      expect(textAt(root, FILE)).toBe('price\n')

      const listed = await client['list-copies'](at)
      if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
      const [copy] = listed.body.copies
      expect(copy).toMatchObject({
        kind: 'own',
        name: 'fee',
        stage: { kind: 'working', notYet: 'waits for the interface' },
        session: { session, dispatchedBy: parent },
      })

      const ends = async (whom: string) =>
        (await historyOf(tree, whom)).filter(({ kind }) => kind === 'run.terminal').length
      const told = async (whom: string, ...steps: readonly (readonly PlannedCall[])[]) => {
        const before = await ends(whom)
        await cliOk(tree, ['send-input', '--session', whom, '--text', plan(...steps)])
        const { results } = await settledWhen(tree, whom, 'the round it was asked for', seen => {
          const over = seen.entries.filter(({ kind }) => kind === 'run.terminal')
          return over.length > before
        })
        return results
      }
      const shown = await told(
        session,
        [read(FILE)],
        [edit(FILE, 'price + fee', 'price + wrong')],
        [copies('show', { copy: copy!.copy })],
        [copies('go_back', { copy: copy!.copy, to: STEP })],
      )
      expect(shown).toMatch(/"steps":\[\{"to":"[\w-]+","before":"[^"]*Files edit/u)
      expect(shown).toContain('done IsolatedCopies go_back')
      expect(textAt(root, FILE)).toBe('price + fee\n')

      const landings = async () => {
        const answer = await client['list-landings']({ ...at, source: shop.instance })
        if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
        return answer.body.landings
      }
      const [landed] = await landings()
      expect(landed).toMatchObject({ kind: 'own', name: 'fee', standing: { kind: 'in' } })
      const { landing } = landed!
      const undo = { ...at, landing, operation: 'undo-once' }
      const rounds = [await ends(parent), await ends(session)]
      expect(await client['undo-landing'](undo)).toMatchObject({ outcome: 'succeeded' })
      expect(await client['undo-landing'](undo)).toMatchObject({ outcome: 'succeeded' })
      await pollUntil('it to be out', landings, ([now]) => now?.standing.kind === 'out')
      expect(textAt(root, FILE)).toBe('price\n')
      await pollUntil(
        'one round for it',
        () => ends(parent),
        now => now > rounds[0]!,
      )
      const heard = async (whom: string) =>
        (await historyOf(tree, whom))
          .filter(({ kind }) => kind === 'message.system_reminder')
          .map(({ payload }) => textsOf(payload).join('\n'))
          .filter(text => text.includes(TAKEN_OUT))
      expect(await heard(parent)).toEqual([expect.stringContaining('do not bring it back')])

      expect(await told(parent, [copies('redo', { landing })])).toContain(
        '"stands":"in the source"',
      )
      expect(textAt(root, FILE)).toBe('price + fee\n')
      expect(await heard(parent)).toHaveLength(1)
      expect([await heard(session), await ends(session)]).toEqual([[], rounds[1]])
    })
    expect(exit).toBe(0)
  },
)
