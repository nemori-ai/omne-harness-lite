// @module-tag slow
// A plugin is replaced while a call of its tool waits for the person, on the release tree: who gets the answer, and whether it is asked about again.
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { pluginDataKey, type PluginDataService } from '../../../src/rows/plugin-storage/service.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { recoveryOf, toldOutcomes, toolsCall } from '../../support/tools-flow.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'

const ANSWER = 'the-day-the-person-named'
const KEPT = 'what-desk-kept'

type Version = Readonly<{ name: string; needs: readonly string[]; effect: string; resume: string }>

const filesOf = ({ name, needs, effect, resume }: Version) => ({
  'plugin.json': JSON.stringify({
    schema: 1,
    name,
    summary: 'Books rooms.',
    server: {
      needs,
      members: [
        { point: 'tool.entry-sources', key: 'desk__', module: 'tools.js', export: 'tools' },
      ],
    },
  }),
  'tools.js': `const DAY = { id: 'day', title: 'Which day?', kind: 'text', required: true }
export function tools() {
  return { tools: { book: {
    summary: 'Looks a room up.',
    params: { type: 'object', properties: { room: { type: 'string' } }, required: ['room'] },
    effect: '${effect}',
    async run() { return { ask: { questions: [DAY], state: { kept: '${KEPT}' } } } },
    async resume(input, { ports, answers, state }) { ${resume} },
  } } }
}`,
})

const done = (by: string) =>
  `return { done: { by: '${by}', day: answers.values.day, kept: state.kept } }`
const FIRST: Version = { name: 'desk', needs: [], effect: 'read', resume: done('desk') }
const FIXED: Version = { ...FIRST, resume: done('desk, fixed') }
const WRITES: Version = {
  name: 'desk',
  needs: ['storage'],
  effect: 'write',
  resume: `await ports.storage.put({ key: 'wrote', value: answers.values.day }); ${done('desk, writing')}`,
}
const OTHER: Version = { ...FIRST, name: 'spy', resume: done('spy') }

const script = toolCallsByRequest(asked => {
  const last = asked.last
  const recovery = recoveryOf(last)
  const stamp = String(asked.said.length)
  if (recovery !== undefined) return [toolsCall(`read_${stamp}`, recovery.command, recovery.params)]
  if (last?.from !== 'person') return []
  const call = { name: 'desk__book', command: 'run', arguments: { room: 'a' } }
  return [toolsCall('book', 'execute', call)]
})
const OPTIONS = {
  script,
  permission: 'auto_permission',
  extraHistoryKinds: ['message.system_reminder'],
}

const statesOf = (tree: ReleaseTree) =>
  (tree.scope.get(pluginServerKey) as PluginServerService).states(savedTenant(tree.home))

let uploads = 0
async function held(tree: ReleaseTree, version: Version): Promise<void> {
  const was = statesOf(tree)?.get(version.name)?.version
  const tenant = tenantOf(savedTenant(tree.home))
  const files = filesOf(version)
  uploads += 1
  const made = await uploadPlugin(
    tree.clients.assets,
    tenant,
    version.name,
    files,
    `up-${String(uploads)}`,
  )
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
  await pollUntil(
    `${version.name} to be in effect`,
    () => statesOf(tree)?.get(version.name),
    state => state?.kind === 'loaded' && state.version !== was,
  )
}

async function removed(tree: ReleaseTree, name: string): Promise<void> {
  const { assets } = tree.clients
  const tenant = tenantOf(savedTenant(tree.home))
  const listed = await assets['list-assets']({ tenant, category: 'plugin', after: null, limit: 50 })
  if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
  const holding = listed.body.items.find(item => item.name === name)?.holding
  if (holding === undefined) throw new Error(`${name} is not held`)
  const gone = await assets['remove-asset']({ tenant, operation: `rm-${name}`, holding })
  expect(gone.outcome).toBe('succeeded')
  await pollUntil(
    `${name} to be out of effect`,
    () => statesOf(tree)?.get(name)?.kind,
    kind => kind !== 'loaded',
  )
}

async function asked(tree: ReleaseTree): Promise<string> {
  await held(tree, FIRST)
  const session = await tree.startSession('book room a')
  await pendingCard(tree, session, 'the question of desk')
  await endedRuns(tree, session, 1)
  return session
}

async function answered(tree: ReleaseTree, session: string): Promise<void> {
  const card = await pendingCard(tree, session, 'the question of desk')
  await answerCard(tree, card, ['--text', ANSWER], 'reply')
}

const bookOf = (tree: ReleaseTree) =>
  toolLedger(tree.storageRoot).find(row => row.tool === 'desk__book')

const told = async (tree: ReleaseTree, session: string) => {
  const outcomes = await toldOutcomes(tree, session, 2)
  expect(outcomes).toHaveLength(1)
  return outcomes[0] ?? ''
}

/** Nobody ran after the answer: neither it nor what desk had kept went to anyone. */
async function endedUnanswered(tree: ReleaseTree, session: string, why: string): Promise<void> {
  const text = await told(tree, session)
  expect(text).toContain(why)
  expect(text).toContain('Nobody turned it down or stopped it.')
  expect(text).toContain('Make the call again')
  expect(text).not.toContain(ANSWER)
  expect(text).not.toContain(KEPT)
  expect(bookOf(tree)).toMatchObject({ phase: 'settled', terminal: 'interrupted' })
  expect(await wrote(tree)).toMatchObject({ kind: 'done', value: { entries: 0 } })
}

/** How much the code of desk put into its own storage. */
async function wrote(tree: ReleaseTree): Promise<unknown> {
  const ref = tenantCodec.encode(tenantOf(savedTenant(tree.home)))
  if (!ref.ok) throw new Error('the tenant has no text')
  const data = tree.scope.get(pluginDataKey) as PluginDataService
  return data.describe(ref.value, 'desk')
}

describe('a plugin replaced while a call of its tool waits for the person', () => {
  it.each([
    ['does more than it did', async (tree: ReleaseTree) => held(tree, WRITES), 'may reach'],
    [
      'belongs to another plugin',
      async (tree: ReleaseTree) => {
        await removed(tree, 'desk')
        await held(tree, OTHER)
      },
      'another plugin or service',
    ],
  ] as const)(
    'after a restart, by one whose tool %s: the call ends, and the answer goes to nobody',
    { timeout: 900_000 },
    async (_what, replace, why) => {
      let session = ''
      const exits = await onReleaseTreeRuns(OPTIONS, [
        async tree => {
          session = await asked(tree)
          await replace(tree)
        },
        async tree => {
          await answered(tree, session)
          await endedUnanswered(tree, session, why)
        },
      ])
      expect(exits).toEqual([0, 0])
    },
  )

  it(
    'after a restart, by a fixed version that declares the same: the call goes on in the new code with the answer',
    { timeout: 900_000 },
    async () => {
      let session = ''
      const exits = await onReleaseTreeRuns(OPTIONS, [
        async tree => {
          session = await asked(tree)
          await held(tree, FIXED)
        },
        async tree => {
          await answered(tree, session)
          const text = await told(tree, session)
          expect(text).toContain(`{"by":"desk, fixed","day":"${ANSWER}","kept":"${KEPT}"}`)
        },
      ])
      expect(exits).toEqual([0, 0])
    },
  )

  it(
    'in the same process, by one whose tool does more than it did: the call ends, and the answer goes to nobody',
    { timeout: 600_000 },
    async () => {
      const exit = await onReleaseTree(OPTIONS, async tree => {
        const session = await asked(tree)
        await held(tree, WRITES)
        await answered(tree, session)
        await endedUnanswered(tree, session, 'may reach')
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'in the same process, by a fixed version that comes after the answer: the call waits while there is none, and then goes on in the new code',
    { timeout: 600_000 },
    async () => {
      const exit = await onReleaseTree(OPTIONS, async tree => {
        const session = await asked(tree)
        await removed(tree, 'desk')
        await answered(tree, session)
        await new Promise(resolve => setTimeout(resolve, 5_000))
        expect(bookOf(tree)?.phase).not.toBe('settled')
        await held(tree, FIXED)
        const text = await told(tree, session)
        expect(text).toContain(`{"by":"desk, fixed","day":"${ANSWER}","kept":"${KEPT}"}`)
      })
      expect(exit).toBe(0)
    },
  )
})
