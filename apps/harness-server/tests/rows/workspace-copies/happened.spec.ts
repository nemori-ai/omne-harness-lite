import { newsReminder } from '@omne-harness/session-adapters/testing'
import {
  instanceId,
  relativePath,
  type CopyMark,
  type LandingId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { createHappened, type RoundEnd } from '../../../src/rows/workspace-copies/happened.ts'
import {
  landingWordsOf,
  notTakenText,
  sentBackText,
  wordText,
} from '../../../src/rows/workspace-copies/words.ts'
import { describeReminder } from '../../../src/rows/workspace-copies/written.ts'
import { fixtureTenant } from '../../entry/support.ts'

const at = { tenant: fixtureTenant('a'), session: 'ses-1' }
const WORKSPACE = `wsp_${'a'.repeat(26)}`
const COPY = instanceId(`wsi_${'c'.repeat(26)}`)!
const [fee, tax] = ['src/fee.ts', 'src/tax.ts'].map(path => relativePath(path)!)
const files = { count: 1, first: [fee!] }
const [before, landing] = ['landing-0', 'landing-1'] as LandingId[]
const passed = { kind: 'passed', command: 'pnpm test' }

const happenedAt = (end: RoundEnd | null, marks: CopyMark[], checked: object = passed) => {
  const copies = {
    list: async () => ({
      kind: 'read',
      copies: [{ copy: COPY, isOwn: true, marks }],
      support: { kind: 'supported' },
    }),
    landed: { told: async () => ({ kind: 'read', value: { kind: 'own', checked } }) },
  } as unknown as WorkspaceCopies<unknown>
  return createHappened({
    copies: () => copies,
    endOf: () => end,
    asSession: async () => ({}),
    attached: async () => [{ workspace: WORKSPACE, instance: COPY }],
  })(at)
}

const MARKS: CopyMark[] = [
  { kind: 'landed', atMs: 3, landing: before! },
  { kind: 'took', atMs: 5, files, by: [], notTaken: [] },
  { kind: 'took', atMs: 7, files: { count: 3, first: [tax!] }, by: [], notTaken: [] },
  { kind: 'landed', atMs: 9, landing: landing! },
]

it('the end of a round brought its files in, and the check that passed was run after them', async () => {
  const read = await happenedAt({ sinceMs: 6, landed: [COPY] }, MARKS)
  const value = read.kind === 'read' ? read.value : []
  expect(value.map(({ path, writes, exit, command }) => [path, writes, exit, command])).toEqual([
    ['src/tax.ts', true, null, null],
    [null, true, null, null],
    [null, false, 0, 'pnpm test'],
  ])
  expect(new Set(value.map(({ ref }) => ref)).size).toBe(value.length)
})

it('a session that went on since is told nothing here, and a check that was not run is none', async () => {
  const none = { kind: 'read', value: [] }
  expect(await happenedAt(null, MARKS)).toEqual(none)
  const unchecked = { kind: 'unchecked', reason: 'no server' }
  expect(await happenedAt({ sinceMs: 8, landed: [COPY] }, MARKS, unchecked)).toEqual(none)
})

it('a check says nothing of a copy that was put off, or that something came into since', async () => {
  const none = { kind: 'read', value: [] }
  expect(await happenedAt({ sinceMs: 10, landed: [] }, MARKS)).toEqual(none)
  const later: CopyMark = { kind: 'took', atMs: 10, files, by: [], notTaken: [] }
  expect(await happenedAt({ sinceMs: 11, landed: [COPY] }, [...MARKS, later])).toEqual(none)
})

it('what cannot be read is not left out silently', async () => {
  const away = createHappened({
    copies: () =>
      ({ list: async () => ({ kind: 'unavailable' }) }) as unknown as WorkspaceCopies<unknown>,
    endOf: () => ({ sinceMs: 0, landed: [] }),
    asSession: async () => ({}),
    attached: async () => [{ workspace: WORKSPACE, instance: COPY }],
  })
  expect(await away(at)).toEqual({ kind: 'unavailable' })
})

const textOf = (message: ReturnType<typeof newsReminder>): string =>
  message.blocks.map(block => ('text' in block ? block.text : '')).join('')

it('a reminder that tells of files others changed is read as a write of each', () => {
  const by = { kind: 'named', reference: 'session:s2', name: 'fees' } as const
  const changed = { how: 'changed', from: null, version: null, lines: null } as const
  const change = { id: 'c1', by, besides: { count: 0, first: [] } }
  const news = [
    { name: null, changes: [{ ...change, files: [{ path: 'src/fee.ts', ...changed }] }] },
  ]
  expect(describeReminder(textOf(newsReminder('r1', news)))).toMatchObject([
    { path: 'src/fee.ts', writes: true, exit: null },
  ])
})

it('whoever goes on hears which files the landing had made were not in their place any more', () => {
  const notThere = { count: 1, first: [fee!] }
  const standing = { kind: 'out', atMs: 1, untilMs: 9, couldNot: null, notThere } as const
  const undone = wordText({
    landing: { landing: landing!, kind: 'own', name: 'fees', files, standing },
    what: 'undone',
    askedBy: null,
  } as never)
  for (const text of [undone, landingWordsOf(standing)])
    expect(text).toMatch(/not in their place, and may be there by another name: src\/fee\.ts/u)
})

it('what came in at an end that was sent back, and what was taken out again, are writes; what did not come in is none', () => {
  const back = sentBackText({ kind: 'brought-in', files, by: [] })
  const undone = wordText({
    landing: { landing: landing!, kind: 'own', name: 'fees', files, standing: { kind: 'out' } },
    what: 'undone',
    askedBy: null,
  } as never)
  for (const text of [back, undone])
    expect(describeReminder(text)).toMatchObject([{ path: null, writes: true, output: text }])
  const clash = { path: fee!, kind: 'same-lines', with: [], putAside: null, lines: null }
  const notTaken = notTakenText({ ...clash, theirs: null } as never)
  expect(describeReminder(notTaken)).toEqual([])
  expect(describeReminder('A goal was set; work on it now.')).toEqual([])
})
