// @module-tag slow
// Where a person is asked when it is needed, work in copies goes on with what that person allowed the dispatching session: on the release tree with a scripted model.
import { pickAtShell } from '../../support/shell-gates.ts'
import { SHARED_SETTINGS } from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { agents, cliOk, plan, plannedModel, type PlannedCall } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { outcomes, registryAs, settledWhen } from '../dispatch/release-support.ts'
import { dispatcherIn, newBase, registered, report, shell, shopIn, textAt, write } from './lines.ts'

const CHECK = 'test -d src'
const OPTIONS = {
  script: plannedModel,
  permission: 'auto_permission',
  // What another model looks at first is sent out all the same: here each gate has to ask the person.
  withoutRows: ['guardian'],
  extraHistoryKinds: ['message.system_reminder'],
} as const
const NOBODY = /no person can be asked here/u
const REFUSED = /nobody could be asked there/u

const sendsOut = (name: string): PlannedCall =>
  agents('dispatch', {
    mode: 'delegate',
    agent: 'general-purpose',
    instruction: plan([write(`src/${name}.ts`, `${name}\n`)], [report(`${name} is done`)]),
    name,
    isolated: true,
  })

type Steps = readonly (readonly PlannedCall[])[]
type Entries = Awaited<ReturnType<typeof historyOf>>
const heardIn = (entries: Entries) => `${toolResults(entries).join('\n')}\n${outcomes(entries)}`

function talkingTo(tree: ReleaseTree, session: string) {
  let replies = 0
  /** Sends one plan; whatever a person is asked on the way is answered so. Answers what was said to the session since, once `heard` is among it. */
  return async (steps: Steps, answers: readonly string[], heard?: RegExp) => {
    const before = await historyOf(tree, session)
    await cliOk(tree, ['send-input', '--session', session, '--text', plan(...steps)])
    for (const option of answers) {
      const card = await pendingCard(tree, session, option)
      await answerCard(tree, card, ['--option', option], `reply-${String((replies += 1))}`)
    }
    const since = (entries: Entries) => entries.filter(({ entryId }) => !known.has(entryId))
    const known = new Set(before.map(({ entryId }) => entryId))
    const { entries } = await settledWhen(tree, session, 'the round it was asked for', seen => {
      const now = since(seen.entries)
      const isOver = now.some(({ kind }) => kind === 'run.terminal')
      return isOver && (heard === undefined || heard.test(heardIn(now)))
    })
    return heardIn(since(entries))
  }
}

it(
  'two lines write, are checked and land on what was allowed for the session that sent them out; on less they are refused before anything is made, and once it is taken back they may no more',
  { timeout: 600_000 },
  async () => {
    const settings = { [SHARED_SETTINGS]: JSON.stringify({ copies: { check: CHECK } }) }
    const root = shopIn(newBase(), { 'src/start.ts': 'start\n', ...settings })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      // Asked about here as well, or a check in the sandbox needs nobody.
      await pickAtShell(tree, 'run', 'ask')
      const shop = await registered(tree, root)
      const { parent, ended } = await dispatcherIn(tree, shop)
      const registry = await registryAs(tree, parent)
      const tell = talkingTo(tree, parent)

      const refused = await tell([[sendsOut('fee')]], [], REFUSED)
      expect(refused).toContain('Changing files in the copy (the Files tool, write; its gate is')
      expect(refused).toContain(`Running the check of the project (${CHECK}; its gate is`)
      expect(refused).toContain('allow it for this session')

      const scratch = write('src/scratch.ts', 'scratch\n')
      await tell([[scratch]], ['allow-session'])
      await tell([[shell(CHECK)]], ['allow-once'])
      const once = await tell([[sendsOut('fee')]], [], REFUSED)
      expect(once).toContain('Running the check of the project')
      expect(once).not.toContain('Changing files in the copy')
      expect(await registry.made()).toEqual([])

      await tell([[shell(CHECK)]], ['allow-session'])
      await tell([[sendsOut('fee'), sendsOut('tax')]], [])
      const made = await registry.made()
      expect(made.map(({ name }) => name).sort()).toEqual(['fee', 'tax'])
      const ends = await Promise.all(made.map(({ id }) => ended(id)))
      expect(
        ends.map(({ landing }) => [landing?.kind, landing?.parts[0]?.checked]),
        JSON.stringify(ends),
      ).toEqual([1, 2].map(() => ['landed', { kind: 'passed', command: CHECK }]))
      expect([textAt(root, 'src/fee.ts'), textAt(root, 'src/tax.ts')]).toEqual(['fee\n', 'tax\n'])
      for (const { session } of made) expect(await tree.cards({ sessionRef: session })).toEqual([])

      const client = savedClients(tree.port, tree.home).workspace
      const at = { tenant: tenantOf(savedTenant(tree.home)), workspace: shop.workspace }
      const listed = await client['list-copies'](at)
      if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
      const calls = JSON.stringify(await historyOf(tree, parent))
      const ids = listed.body.copies.map(copy => (copy.kind === 'own' ? copy.session?.callId : ''))
      expect(new Set(ids).size).toBe(2)
      for (const id of ids) expect(calls).toContain(`"${id!}"`)

      const { principal, tenant } = await loginAccess(tree)
      const owner = { kind: 'asset', category: 'tool', name: 'Files' } as const
      const item = { principal, tenant, owner, item: 'write' }
      const before = await faceOf(tree).describe(item)
      if (before.kind !== 'described') throw new Error(JSON.stringify(before))
      const value = { kind: 'permission', pick: 'ask' } as const
      const operation = 'files-write-ask'
      const expectedRevision = before.item.revision
      expect(await faceOf(tree).set({ ...item, operation, expectedRevision, value })).toMatchObject(
        { kind: 'written' },
      )
      const again = await talkingTo(tree, made[0]!.session)([[write('src/late.ts', 'late\n')]], [])
      expect(again).toMatch(NOBODY)
      expect(textAt(root, 'src/late.ts')).toBeNull()
    })
    expect(exit).toBe(0)
  },
)
