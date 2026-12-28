// @module-tag slow
// A graph has several agents change files side by side: on the release tree with a planned model.
import { expect, it } from 'vitest'
import { cliOk, direct, plan, plannedFollowing } from '../../support/planned-model.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { settledWhen } from '../dispatch/release-support.ts'
import { dispatcherIn, edit, newBase, read, registered, report, shopIn, textAt } from './lines.ts'

const NAMES = ['fee', 'tax'] as const
/** A text in a graph is an expression, and in one a text is quoted. */
const text = (value: string) => JSON.stringify(value)
const items = NAMES.map(name => {
  const file = `src/${name}.ts`
  const steps = plan([read(file)], [edit(file, 'none', name)], [report(`${name} is done`)])
  return `{"name": ${text(name)}, "work": ${text(steps)}}`
})
const bad = { to: 'bad', set: { said: 'json(answer)' } }
const GRAPH = {
  start: 'take',
  vars: { all: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'each' } } },
    each: {
      kind: 'map',
      over: `[${items.join(', ')}]`,
      join: 'settle',
      body: {
        start: 'work',
        vars: { said: null },
        nodes: {
          work: {
            kind: 'agent',
            agent: "'general-purpose'",
            instruction: 'item.work',
            isolated: true,
            name: 'item.name',
            exits: {
              report: { to: 'good', set: { said: 'answer.text' } },
              failed: bad,
              withdrawn: bad,
              blocked: bad,
            },
          },
          good: { kind: 'return', value: 'said' },
          bad: { kind: 'raise', reason: 'said' },
        },
      },
      exits: { done: { to: 'end', set: { all: 'json(answer.results)' } } },
    },
    end: { kind: 'finish', reply: 'all', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}

it(
  'each works in a copy under its own name, and what they changed is in the source when the workflow ends',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(
      newBase(),
      Object.fromEntries(NAMES.map(name => [`src/${name}.ts`, 'none\n'])),
    )
    const options = {
      script: plannedFollowing,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    } as const
    const exit = await onReleaseTree(options, async tree => {
      const { parent, registry } = await dispatcherIn(tree, await registered(tree, root))
      const params = { graph: GRAPH, input: 'both of them' }
      const call = direct('DynamicWorkflow', {
        command: 'run',
        intent: 'run the workflow',
        params,
      })
      await cliOk(tree, ['send-input', '--session', parent, '--text', plan([call])])
      const { outcomes } = await settledWhen(
        tree,
        parent,
        'the outcome of the workflow',
        seen => seen.outcomes.includes('is done') || seen.outcomes.includes('fail'),
      )
      expect(outcomes).toMatch(/fee is done.*tax is done/su)
      expect(NAMES.map(name => textAt(root, `src/${name}.ts`))).toEqual(['fee\n', 'tax\n'])
      expect(await registry.made()).toMatchObject([{ mode: 'workflow', state: 'reported' }])
    })
    expect(exit).toBe(0)
  },
)
