// @module-tag slow
// Three agents at once in copies of one repository, on the release tree with a planned model.
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { plannedModel } from '../../support/planned-model.ts'
import { onReleaseTreeRuns } from '../../support/release-tree.ts'
import {
  dispatcherIn,
  edit,
  newBase,
  put,
  read,
  registered,
  report,
  shopIn,
  textAt,
} from './lines.ts'

const COMMITTED = {
  '.gitignore': 'node_modules\n',
  'src/fee.ts': 'fee: none\n',
  'src/coupon.ts': 'coupon: none\n',
  'src/tax.ts': 'tax: none\n',
}
const NAMES = ['fee', 'coupon', 'tax'] as const

it(
  'three lines that change files of their own all come to the source, whole and one after the other; what a person has there and did not commit is untouched',
  { timeout: 480_000 },
  async () => {
    const base = newBase()
    const root = shopIn(base, COMMITTED)
    put(root, { 'notes.md': 'mine, not told to git\n', 'src/tax.ts': 'tax: none\nmine\n' })
    const exits = await onReleaseTreeRuns(
      { script: plannedModel, permission: 'bypass-permissions' },
      [
        async tree => {
          const shop = await registered(tree, root)
          const { begun, ended } = await dispatcherIn(tree, shop)
          const seen = new Set<string>()
          const watching = setInterval(() => {
            for (const name of NAMES) seen.add(`${name} ${String(textAt(root, `src/${name}.ts`))}`)
          }, 5)
          const lines = await Promise.all(
            NAMES.map(name =>
              begun(name, [
                [read(`src/${name}.ts`)],
                [edit(`src/${name}.ts`, `${name}: none`, `${name}: half`)],
                [edit(`src/${name}.ts`, `${name}: half`, `${name}: whole`)],
                [report(`${name} is done`)],
              ]),
            ),
          )
          const ends = await Promise.all(lines.map(({ id }) => ended(id)))
          clearInterval(watching)
          expect(ends).toMatchObject(
            NAMES.map(name => ({
              state: 'reported',
              report: { text: `${name} is done` },
              landing: {
                kind: 'landed',
                parts: [{ landed: { count: 1, first: [`src/${name}.ts`] }, left: { count: 0 } }],
              },
            })),
          )
          expect(NAMES.map(name => textAt(root, `src/${name}.ts`))).toEqual([
            'fee: whole\n',
            'coupon: whole\n',
            'tax: whole\nmine\n',
          ])
          expect([...seen].filter(text => text.includes('half') || text.endsWith('null'))).toEqual(
            [],
          )
          expect(textAt(root, 'notes.md')).toBe('mine, not told to git\n')
          const status = execFileSync('git', ['status', '--porcelain'], {
            cwd: root,
            encoding: 'utf8',
          })
          expect(status.split('\n').filter(Boolean)).toEqual([
            ' M src/coupon.ts',
            ' M src/fee.ts',
            ' M src/tax.ts',
            '?? notes.md',
          ])
        },
      ],
    )
    expect(exits).toEqual([0])
  },
)
