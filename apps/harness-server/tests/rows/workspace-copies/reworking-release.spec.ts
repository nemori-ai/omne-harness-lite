// @module-tag slow
// What a line of work did does not come together with the source, or fails its check: the same session puts it right and it lands, on the release tree with a scripted model.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { DispatchId } from '@omne-harness/dispatch-contract'
import { SHARED_SETTINGS } from '@omne-harness/workspace-contract'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  historyOf,
  onReleaseTree,
  textsOf,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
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

const OPTIONS = {
  script: reworkingModel,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const
type Entries = Awaited<ReturnType<typeof historyOf>>

/** Whoever spoke in a session, and how its rounds ended: a round that did not end by itself had somebody go on with it. */
async function heardIn(tree: ReleaseTree, session: string) {
  const entries: Entries = await historyOf(tree, session)
  const texts = (kind: string) =>
    entries.filter(entry => entry.kind === kind).map(entry => textsOf(entry.payload).join('\n'))
  return {
    said: texts('message.user'),
    rounds: entries.filter(entry => entry.kind === 'run.terminal').length,
    sentBack: texts('message.system_reminder').filter(text =>
      text.includes('Your changes are not in the source yet'),
    ),
  }
}

const settings = (copies: object) => ({ [SHARED_SETTINGS]: JSON.stringify({ copies }) })

it(
  'of two that change the same line the later one brings both together in the round it is in, and both are in the source with nobody saying a word',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { 'src/fee.ts': 'fee: none\n' })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const { begun, ended, registry } = await dispatcherIn(tree, await registered(tree, root))
      const both = [[shell(`printf 'fee: one and two\\n' > src/fee.ts`)]]
      const lines = await Promise.all(
        ['one', 'two'].map(name =>
          begun(
            name,
            [
              [read('src/fee.ts')],
              [edit('src/fee.ts', 'fee: none', `fee: ${name}`)],
              [report(`${name} is done`)],
            ],
            undefined,
            both,
          ),
        ),
      )
      const ends = await Promise.all(lines.map(({ id }) => ended(id)))
      expect(
        ends.map(({ landing }) => landing?.kind),
        JSON.stringify(ends),
      ).toEqual(['landed', 'landed'])
      expect(textAt(root, 'src/fee.ts')).toBe('fee: one and two\n')

      const heard = await Promise.all(lines.map(({ session }) => heardIn(tree, session)))
      expect(heard.map(({ rounds }) => rounds)).toEqual([1, 1])
      expect(heard.map(({ said }) => said)).toEqual([[], []])
      expect(heard.map(({ sentBack }) => sentBack.length).sort()).toEqual([0, 1])
      expect(heard.flatMap(({ sentBack }) => sentBack)[0]).toContain('src/fee.ts')
      const made = await registry.made()
      expect(new Set(made.map(({ id }) => id))).toEqual(new Set(lines.map(({ id }) => id)))
    })
    expect(exit).toBe(0)
  },
)

it(
  'one that does not pass the check puts it right in the round it is in, and what lands is what passed',
  { timeout: 480_000 },
  async () => {
    const check =
      'sleep 16; grep -q shipping src/total.ts || { echo "1 of 2 failed: no shipping"; exit 1; }'
    const root = shopIn(newBase(), { 'src/total.ts': 'price\n', ...settings({ check }) })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      const { id, session } = await begun(
        'fee',
        [
          [read('src/total.ts')],
          [edit('src/total.ts', 'price', 'price + fee')],
          [report('fee is done')],
        ],
        undefined,
        [[shell(`printf 'price + shipping\\n' > src/total.ts`)]],
      )
      expect(await ended(id)).toMatchObject({ state: 'reported', landing: { kind: 'landed' } })
      expect(textAt(root, 'src/total.ts')).toBe('price + shipping\n')
      const { rounds, sentBack } = await heardIn(tree, session)
      expect([rounds, sentBack.length]).toEqual([1, 1])
      expect(sentBack[0]).toContain('1 of 2 failed: no shipping')
    })
    expect(exit).toBe(0)
  },
)

/** Stands for an installer: what the project depends on is there once it ran after the list changed. */
const INSTALL = 'cp package.json installed.json'
const HAS_ALL = 'cmp package.json installed.json'

it(
  'what the project depends on is brought in line before the check once a line or the source changed it, and nobody has to say so',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), {
      '.gitignore': 'installed.json\n',
      'package.json': '{ "zod": 3 }\n',
      'src/a.ts': 'a\n',
      ...settings({ prepare: INSTALL, check: HAS_ALL }),
    })
    put(root, { 'installed.json': '{ "zod": 3 }\n' })
    const script: GatewayScript = request => {
      const { asked } = request
      const isLater = asked.mentions('and waited for the other') && asked.by('tool').length > 0
      const isReported = asked.said.some(({ calls }) => calls.some(each => each.id === 'reports'))
      if (!isLater || isReported) return reworkingModel(request)
      const isThere = textAt(root, 'package.json')?.includes('4') === true
      const id = isThere ? 'reports' : `wait_${String(asked.said.length)}`
      const { tool, arguments: args } = isThere ? report('later is done') : shell('sleep 3')
      return toolCallsByRequest(() => [{ id, tool, arguments: JSON.stringify(args) }])(request)
    }
    const exit = await onReleaseTree({ ...OPTIONS, script }, async tree => {
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      const end = async (id: DispatchId) => (await ended(id)).landing
      const later = await begun('later', [[shell('echo b > src/b.ts # and waited for the other')]])
      const adds = await begun('adds', [
        [shell(`printf '{ "zod": 4 }\\n' > package.json`)],
        [report('adds is done')],
      ])
      expect(await end(adds.id)).toMatchObject({ kind: 'landed' })
      expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe('{ "zod": 4 }\n')
      expect(textAt(root, 'installed.json')).toBe('{ "zod": 3 }\n')
      expect(await end(later.id)).toMatchObject({ kind: 'landed' })
      expect(textAt(root, 'src/b.ts')).toBe('b\n')
      for (const { session } of [adds, later])
        expect(await heardIn(tree, session)).toMatchObject({ rounds: 1, sentBack: [] })
    })
    expect(exit).toBe(0)
  },
)
