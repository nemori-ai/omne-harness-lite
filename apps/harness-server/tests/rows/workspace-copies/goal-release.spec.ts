// @module-tag slow
// A line with a goal clashes with the source at the end of its round: on the release tree with a scripted model.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { savedClients, sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { goalsOf } from '../goal/journey.ts'
import { treeOf } from '../media-intake/support.ts'
import {
  dispatcherIn,
  edit,
  newBase,
  put,
  read,
  registered,
  report,
  reworkingModel,
  shell,
  shopIn,
  textAt,
} from './lines.ts'

const FILE = 'src/fee.ts'

it(
  'is not judged while its work was sent back: it puts that right in the same round, lands, and only then is judged, once, and has reached its goal',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { '.gitignore': 'go-on\n', [FILE]: 'fee: none\n' })
    const seenByJudge: (string | null)[] = []
    const script = answeringDecisions(reworkingModel, () => {
      seenByJudge.push(textAt(root, FILE))
      return { criterion: 'holds' }
    })
    const exit = await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const shop = await registered(tree, root)
      const { begun, ended } = await dispatcherIn(tree, shop)
      const { workspace, goal } = savedClients(tree.port, tree.home)
      const tenant = tenantOf(savedTenant(tree.home))
      const line = await begun(
        'fee',
        [
          [read(FILE)],
          [shell('until [ -f go-on ]; do sleep 0.2; done')],
          [edit(FILE, 'fee: none', 'fee: one')],
          [report('the fee is there')],
        ],
        undefined,
        [[shell(`printf 'fee: by hand and one\\n' > ${FILE}`)]],
      )
      const session = String(line.session)
      const draft = {
        purpose: 'have a fee',
        criteria: [{ statement: 'there is a fee', evidence: { kind: 'activity' } }],
      }
      const set = await goal['write-goal']({
        tenant,
        session: sessionRef(session),
        operation: 'op-set-1',
        proposal: { kind: 'set', draft: treeOf(draft) },
        words: null,
      } as never)
      expect(set).toMatchObject({ outcome: 'succeeded' })
      await pollUntil(
        'the line to have read the file',
        () => historyOf(tree, session),
        entries => entries.some(({ kind }) => kind === 'message.tool'),
      )
      put(root, { [FILE]: 'fee: by hand\n' })
      const listed = await workspace['list-copies']({ tenant, workspace: shop.workspace })
      const [copy] = listed.outcome === 'succeeded' ? listed.body.copies : []
      if (copy?.kind !== 'own') throw new Error(JSON.stringify(listed))
      writeFileSync(join(copy.directory, 'go-on'), '')

      expect((await ended(line.id)).landing).toMatchObject({ kind: 'landed' })
      const { agent, goals } = await goalsOf(tree, session)
      const settled = await pollUntil(
        'the goal to settle',
        () => goals.read(agent, session),
        answer => answer.kind === 'done' && answer.value?.state.status === 'settled',
      )
      expect(settled).toMatchObject({ value: { state: { outcome: { kind: 'achieved' } } } })
      expect(seenByJudge, JSON.stringify(settled)).toEqual(['fee: by hand and one\n'])
      expect(textAt(root, FILE)).toBe('fee: by hand and one\n')
      const rounds = (await historyOf(tree, session)).filter(({ kind }) => kind === 'run.terminal')
      expect(rounds).toHaveLength(1)
    })
    expect(exit).toBe(0)
  },
)
