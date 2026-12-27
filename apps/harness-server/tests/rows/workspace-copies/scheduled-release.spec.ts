// @module-tag slow
// Work that a line starts for later is done where its copy came from: on the release tree with a scripted model.
import { expect, it } from 'vitest'
import { command, plannedStep } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil, toolCallsByRequest } from '../../support/release-tree.ts'
import { dispatcherIn, newBase, registered, report, shopIn, textAt, write } from './lines.ts'

const PURPOSE = 'write down the prices of the month'
const LATER = write('src/month.ts', 'month\n')
/** The planned model, which writes one file where it is given that purpose. */
const model = toolCallsByRequest(asked => {
  const planned = plannedStep(asked)
  if (planned.length > 0 || !asked.transcript.includes(PURPOSE)) return planned
  const isAsker = asked.said.some(({ text }) => text.includes('PLAN '))
  const isDone = asked.said.some(({ calls }) => calls.length > 0)
  if (isAsker || isDone) return []
  return [{ id: 'call_later', tool: LATER.tool, arguments: JSON.stringify(LATER.arguments) }]
})

it(
  'a job that a line in a copy starts in a new session works in the source and may write there, though nothing named a place',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { 'src/price.ts': 'price\n' })
    const options = { script: model, permission: 'bypass-permissions' } as const
    const exit = await onReleaseTree(options, async tree => {
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      const criteria = [{ statement: 'it is written down', evidence: { kind: 'activity' } }]
      const work = {
        kind: 'agent',
        instruction: { purpose: PURPOSE, criteria },
        session: { mode: 'new' },
      }
      const { id } = await begun('later', [
        [command('Jobs', 'start', { work }, 'test call')],
        [report('it is started')],
      ])
      expect((await ended(id)).state).toBe('reported')
      await pollUntil(
        'the job to have written in the source',
        async () => textAt(root, 'src/month.ts'),
        text => text === 'month\n',
      )
    })
    expect(exit).toBe(0)
  },
)
