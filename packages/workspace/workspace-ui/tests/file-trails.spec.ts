import { expect, it } from 'vitest'
import { FileTrails, followed, type TrailStep } from '../src/model/file-trails.ts'
import { tenant } from './fixtures/fake-files.ts'

const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const told = { name: '7', isPast: false }
const moved = (from: string, to: string): TrailStep => ({ kind: 'moved', from, to, ...told })
const removed = (path: string): TrailStep => ({ kind: 'removed', path, ...told })
const written = (path: string): TrailStep => ({ kind: 'written', path, ...told })
const past = (step: TrailStep): TrailStep => ({ ...step, isPast: true })
const at = (path: string) => ({ path, apart: null })
const apart = (path: string) => ({ path, apart: '7' })

it.each([
  ['moved', [moved('src/a.ts', 'b.ts')], at('b.ts')],
  ['its directory was moved', [moved('src', 'lib/x')], at('lib/x/a.ts')],
  ['moved twice', [moved('src/a.ts', 'b.ts'), moved('b.ts', 'c.ts')], at('c.ts')],
  ['moved away and back', [moved('src/a.ts', 'b.ts'), moved('b.ts', 'src/a.ts')], at('src/a.ts')],
  [
    'another came to where it was, after it left',
    [moved('src', 'lib'), moved('x', 'src')],
    at('lib/a.ts'),
  ],
  ['another took its place', [moved('b.ts', 'src/a.ts')], apart('src/a.ts')],
  ['another directory took the place of its own', [moved('x', 'src')], apart('src/a.ts')],
  ['removed', [removed('src/a.ts')], apart('src/a.ts')],
  ['its directory was removed', [removed('src')], apart('src/a.ts')],
  ['removed where it went', [moved('src', 'lib'), removed('lib')], apart('lib/a.ts')],
  [
    'set apart, whatever comes after',
    [removed('src'), moved('src/a.ts', 'b.ts')],
    apart('src/a.ts'),
  ],
  [
    'others of a like name',
    [moved('src/a.tsx', 'b'), removed('sr'), moved('b', 'src/a')],
    at('src/a.ts'),
  ],
  ['moved before anything was known', [past(moved('src/a.ts', 'b.ts'))], apart('src/a.ts')],
  ['elsewhere, before anything was known', [past(moved('x', 'y'))], at('src/a.ts')],
])('a file that was %s', (_what, steps, where) => {
  expect(followed(at('src/a.ts'), steps)).toEqual({ where, isWritten: false })
})

it.each([
  ['moved', [moved('src/a.ts', 'b.ts')]],
  ['moved with its directory', [moved('src', 'lib')]],
  ['removed', [removed('src/a.ts')]],
])('what is %s after the file was lost is another', (_what, steps) => {
  expect(followed(at('src/a.ts'), steps, true).where).toEqual(apart('src/a.ts'))
})

it.each([
  ['where it was', [written('src/a.ts'), moved('src/a.ts', 'b.ts')], true],
  ['where it went', [moved('src/a.ts', 'b.ts'), written('b.ts')], true],
  ['not where it went before it was there', [written('b.ts'), moved('src/a.ts', 'b.ts')], false],
  ['not where it was once it had left', [moved('src/a.ts', 'b.ts'), written('src/a.ts')], false],
])('a file is known to be written anew: %s', (_what, steps, isWritten) => {
  expect(followed(at('src/a.ts'), steps)).toEqual({ where: at('b.ts'), isWritten })
})

it('a move that is said and recorded counts once, whichever comes first; the same move later is another', async () => {
  let recordedMeanwhile = (): void => undefined
  const trails = new FileTrails(async () => recordedMeanwhile())
  const record = (position: number, isPast = false) =>
    trails.recorded(
      AT,
      [{ position, by: { kind: 'person' }, files: [{ kind: 'moved', from: 'a', path: 'b' }] }],
      isPast,
    )
  recordedMeanwhile = () => record(1)
  await trails.said(AT, { from: 'a', to: 'b' })
  expect(trails.count(AT)).toBe(1)
  recordedMeanwhile = () => undefined
  const other = { ...AT, instance: 'wsi_2' }
  await trails.said(other, { from: 'a', to: 'b' })
  await trails.said(other, { from: 'a', to: 'b' })
  expect(trails.count(other)).toBe(1)
  trails.recorded(
    other,
    [{ position: 1, by: { kind: 'person' }, files: [{ kind: 'moved', from: 'a', path: 'b' }] }],
    false,
  )
  expect(trails.count(other)).toBe(1)
  record(2)
  expect(trails.since(AT, 1).map(({ name }) => name)).toEqual(['2.0'])
})
