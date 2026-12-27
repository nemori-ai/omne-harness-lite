import {
  relativePath,
  type CopyMark,
  type LandingId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { createHappened } from '../../../src/rows/workspace-copies/happened.ts'
import { fixtureTenant } from '../../entry/support.ts'

const at = { tenant: fixtureTenant('a'), session: 'ses-1' }
const WORKSPACE = `wsp_${'a'.repeat(26)}`
const [SOURCE, COPY] = ['b', 'c'].map(letter => `wsi_${letter.repeat(26)}`) as [string, string]
const [fee, tax] = ['src/fee.ts', 'src/tax.ts'].map(path => relativePath(path)!)
const files = { count: 1, first: [fee!] }
const landing = 'landing-1' as LandingId

const happenedAt = (
  instance: string,
  { marks = [], landings = [] }: Readonly<{ marks?: CopyMark[]; landings?: object[] }>,
  over: object = {},
) => {
  const copies = {
    list: async () => ({
      kind: 'read',
      copies: [{ copy: COPY, isOwn: true, marks }],
      support: { kind: 'supported' },
    }),
    landed: {
      told: async () => ({
        kind: 'read',
        value: { kind: 'own', checked: { kind: 'passed', command: 'pnpm test' } },
      }),
      list: async () => ({ kind: 'read', landings, next: null }),
    },
    ...over,
  } as unknown as WorkspaceCopies<unknown>
  return createHappened({
    copies: () => copies,
    asSession: async () => ({}),
    attached: async () => [{ workspace: WORKSPACE, instance }],
  })(at)
}

it('in a copy, what was brought in was written there, and the check that passed was run after it', async () => {
  const marks: CopyMark[] = [
    { kind: 'took', atMs: 5, files, by: [], notTaken: [] },
    { kind: 'sent-back', atMs: 6, why: 'clashing' },
    { kind: 'took', atMs: 7, files: { count: 3, first: [tax!] }, by: [], notTaken: [] },
    { kind: 'landed', atMs: 9, landing },
  ]
  const read = await happenedAt(COPY, { marks })
  const value = read.kind === 'read' ? read.value : []
  expect(value.map(({ atMs, path, writes, exit, command }) => [atMs, path, writes, exit, command]))
    .toMatchInlineSnapshot(`
    [
      [
        5,
        "src/fee.ts",
        true,
        null,
        null,
      ],
      [
        7,
        "src/tax.ts",
        true,
        null,
        null,
      ],
      [
        7,
        null,
        true,
        null,
        null,
      ],
      [
        9,
        null,
        false,
        0,
        "pnpm test",
      ],
    ]
  `)
  expect(new Set(value.map(({ ref }) => ref)).size).toBe(value.length)
})

it('in the source, what landed was written there, and written again where it was undone', async () => {
  const landings = [
    { landing, atMs: 5, files, standing: { kind: 'in' } },
    { landing: 'landing-2', atMs: 6, files, standing: { kind: 'out', atMs: 8 } },
  ]
  const read = await happenedAt(SOURCE, { landings })
  const value = read.kind === 'read' ? read.value : []
  expect(value.map(({ atMs, writes }) => [atMs, writes])).toEqual([
    [5, true],
    [6, true],
    [8, true],
  ])
})

it('a check that could not be run is none that was, and what cannot be read is not left out silently', async () => {
  const told = async () => ({
    kind: 'read',
    value: { kind: 'own', checked: { kind: 'unchecked', reason: 'no server' } },
  })
  const marks: CopyMark[] = [{ kind: 'landed', atMs: 9, landing }]
  expect(await happenedAt(COPY, { marks }, { landed: { told } })).toEqual({
    kind: 'read',
    value: [],
  })
  const away = { list: async () => ({ kind: 'unavailable', diagnostic: 'x' }) }
  expect(await happenedAt(COPY, {}, away)).toEqual({ kind: 'unavailable' })
})
