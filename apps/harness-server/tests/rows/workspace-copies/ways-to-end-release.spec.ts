// @module-tag slow
// How work in copies of one repository ends when it does not all come to the source, on the release tree with a planned model.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { DispatchShown } from '@omne-harness/dispatch-contract'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { command, plannedModel } from '../../support/planned-model.ts'
import { SHARED_SETTINGS } from '@omne-harness/workspace-contract'
import { onReleaseTree } from '../../support/release-tree.ts'
import { settled } from '../dispatch/release-support.ts'
import {
  dispatcherIn,
  edit,
  newBase,
  read,
  registered,
  report,
  shopIn,
  textAt,
  write,
} from './lines.ts'

const OPTIONS = { script: plannedModel, permission: 'bypass-permissions' } as const
const statusOf = (cwd: string): readonly string[] =>
  execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)

function copyOf({ isolation }: DispatchShown): string {
  const copies = isolation?.copies
  if (copies?.kind !== 'laid') throw new Error('no copy was laid')
  return copies.roots[0]!.root
}

it(
  'of two that change the same line the first comes to the source; the other stops, names the file, and keeps its copy',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { 'src/fee.ts': 'fee: none\n', 'src/tax.ts': 'tax: none\n' })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      const lines = await Promise.all(
        ['one', 'two'].map(name =>
          begun(name, [
            [read('src/fee.ts')],
            [edit('src/fee.ts', 'fee: none', `fee: ${name}`), write(`src/${name}.ts`, `${name}\n`)],
            [report(`${name} is done`)],
          ]),
        ),
      )
      const ends = await Promise.all(lines.map(({ id }) => ended(id)))
      const kinds = ends.map(end => end.landing?.kind)
      expect([...kinds].sort()).toEqual(['landed', 'sent-back'])
      const [first, late] = kinds[0] === 'landed' ? ['one', 'two'] : ['two', 'one']
      const stopped = ends[kinds.indexOf('sent-back')]!
      expect(stopped).toMatchObject({
        state: 'reported',
        report: { text: `${late} is done` },
        landing: {
          reason: expect.stringContaining('src/fee.ts') as unknown,
          parts: [{ landed: { count: 0 }, left: { count: 2 } }],
        },
      })
      expect(stopped.landing?.reason).toContain(`"${first}"`)
      expect(textAt(root, 'src/fee.ts')).toBe(`fee: ${first}\n`)
      expect(statusOf(root)).toEqual([' M src/fee.ts', `?? src/${first}.ts`])
      const both = readFileSync(join(copyOf(stopped), 'src/fee.ts'), 'utf8')
      for (const side of ['one', 'two']) expect(both).toContain(`fee: ${side}\n`)
      expect(readFileSync(join(copyOf(stopped), `src/${late}.ts`), 'utf8')).toBe(`${late}\n`)
      const { entries } = await settled(tree, lines[kinds.indexOf('sent-back')]!.session)
      expect(JSON.stringify(entries)).toContain(`${late} is done`)
    })
    expect(exit).toBe(0)
  },
)

/** The model of one line answers no more once its file is written. */
const failing: GatewayScript = request => {
  const { transcript } = request.asked
  const isDone = request.asked.by('tool').length > 0
  return transcript.includes('from-failed') && isDone
    ? { status: 400, contentType: 'application/json', body: '{"error":{"message":"no more"}}' }
    : plannedModel(request)
}

it(
  'nothing of a line that failed or was withdrawn is in the source, and the one beside them comes in',
  { timeout: 480_000 },
  async () => {
    const root = shopIn(newBase(), { 'src/fee.ts': 'fee: none\n' })
    const exit = await onReleaseTree({ ...OPTIONS, script: failing }, async tree => {
      const { begun, ended, registry } = await dispatcherIn(tree, await registered(tree, root))
      const written = (name: string) => [write(`src/${name}.ts`, `from-${name}\n`)]
      const failed = await begun('failed', [written('failed'), [report('never')]])
      const held = command('Shell', 'execute', { script: 'sleep 600' }, 'wait')
      const withdrawn = await begun('withdrawn', [written('withdrawn'), [held]])
      const whole = await begun('whole', [written('whole'), [report('whole is done')]])
      const shown = async () => copyOf(await registry.shown(withdrawn.id))
      await expect
        .poll(
          async () => existsSync(join(await shown().catch(() => '/none'), 'src/withdrawn.ts')),
          {
            timeout: 120_000,
          },
        )
        .toBe(true)
      expect(await registry.dispatching.withdraw(registry.ctx, withdrawn.id)).toMatchObject({
        kind: 'done',
      })
      expect(await ended(whole.id)).toMatchObject({ landing: { kind: 'landed' } })
      expect(await ended(withdrawn.id)).toMatchObject({ state: 'withdrawn' })
      expect(await ended(failed.id)).toMatchObject({ state: 'failed', landing: { kind: 'open' } })
      expect(statusOf(root)).toEqual(['?? src/whole.ts'])
    })
    expect(exit).toBe(0)
  },
)

it(
  'a project that names what prepares a copy has its gate foreseen, and one that names a check is refused and told why',
  { timeout: 480_000 },
  async () => {
    const settings = (copies: object) => ({ [SHARED_SETTINGS]: JSON.stringify({ copies }) })
    const prepared = shopIn(newBase(), settings({ prepare: 'true' }))
    const checked = shopIn(newBase(), settings({ check: 'npm test' }))
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const one = await dispatcherIn(tree, await registered(tree, prepared))
      const { id } = await one.begun('one', [[write('one.txt', 'one\n')], [report('one is done')]])
      const ended = await one.ended(id)
      expect(ended).toMatchObject({ isolation: { notes: [] }, landing: { kind: 'landed' } })
      const two = await dispatcherIn(tree, await registered(tree, checked))
      expect(await two.ask('two', [[report('never')]])).toMatchObject({
        kind: 'refused',
        reason: 'copies-not-laid',
        detail: expect.stringContaining('copies.check: npm test') as unknown,
      })
    })
    expect(exit).toBe(0)
  },
)

const ROUNDS = 5
const NAMES = ['fee', 'coupon', 'tax'] as const

it(
  'five times three lines one after the other all come in, more than there may be copies at once',
  { timeout: 900_000 },
  async () => {
    const root = shopIn(newBase(), { 'start.txt': 'start\n' })
    const exit = await onReleaseTree(OPTIONS, async tree => {
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      for (let round = 1; round <= ROUNDS; round += 1) {
        const ends = await Promise.all(
          NAMES.map(async part => {
            const name = `${part}-${String(round)}`
            const { id } = await begun(name, [[write(`${name}.txt`, name)], [report('done')]])
            return ended(id)
          }),
        )
        expect(ends.map(({ landing }) => landing?.kind)).toEqual(NAMES.map(() => 'landed'))
      }
      expect(statusOf(root)).toHaveLength(ROUNDS * NAMES.length)
    })
    expect(exit).toBe(0)
  },
)
