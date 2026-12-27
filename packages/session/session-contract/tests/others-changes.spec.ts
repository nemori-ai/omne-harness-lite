import type { SystemReminderMessage } from '@omne-harness/message'
import {
  deriveSessionOperation,
  openWork,
  wakingInputs,
  type HeardPlace,
  type ProducerFact,
} from '@omne-harness/session-contract'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { describe, expect, it } from 'vitest'
import { othersChangedInput } from '../src/others-changed-input.ts'
import { lastKnownOf, toldFilesAfter } from '../src/told-files.ts'
import {
  touchedFilesAfter,
  touchedSince,
  type FileTouch,
  type TouchedFile,
} from '../src/touched-files.ts'
import { scene } from './scene.ts'

const at = { workspace: 'wsp_1', instance: 'wsi_1' }
const place = (position: number): HeardPlace => ({ ...at, position })
const mark = (version: string, atMs: number) => ({
  ...at,
  path: 'cart.ts',
  atMs,
  askedMs: 1,
  version,
  stamp: { sizeBytes: 3, modifiedMs: atMs },
  isGone: false,
  isCompared: false,
})
const change = (id: string) => ({
  ...at,
  id,
  by: { kind: 'person' } as const,
  name: null,
  files: [{ path: 'cart.ts', how: 'changed' as const, lines: [{ start: 9, count: 1 }] }],
})
const reminder = {
  id: 'msg_1',
  role: 'system_reminder',
  blocks: [
    {
      kind: 'text',
      id: 'blk_1',
      visibility: { toHuman: true, toModel: true },
      text: 'cart.ts changed.',
    },
  ],
} as unknown as SystemReminderMessage

type Told = Extract<ProducerFact, { kind: 'others-changed' }>
const told = (name: string, value: Partial<Told> = {}): Told => ({
  kind: 'others-changed',
  source: evidence(name),
  reminder,
  from: [],
  heard: [place(4)],
  marks: [mark('v4', 40)],
  changes: [change('c4')],
  ...value,
})

async function resting() {
  const s = scene()
  await s.create()
  const receive = (fact: ProducerFact) =>
    s.commit({
      kind: 'receive',
      input: { ...s.base, operation: deriveSessionOperation({ kind: 'fact', fact }), fact },
    })
  const seen = { kind: 'seen', atMs: 1, path: 'cart.ts', version: 'v1', stamp: null } as const
  succeeded(
    await receive({
      kind: 'files-touched',
      producer: { kind: 'tool', call: 'call-1' },
      source: evidence('touched'),
      fileTouches: [{ ...at, files: [seen] }],
    }),
    'the read',
  )
  return { s, receive }
}

async function working() {
  const made = await resting()
  await made.s.accept('begin')
  await made.s.start()
  return made
}

describe('what others changed, told to a session', () => {
  it('is one quiet input whose changes, marks and place are in the same commit, and is told once', async () => {
    const { s, receive } = await working()
    const fact = told('first')
    const receipt = succeeded(await receive(fact), 'told')
    const work = await s.read()
    const input = othersChangedInput(work.session, fact)
    expect(work.pending).toContain(input)
    expect(wakingInputs(work)).not.toContain(input)
    expect(work.heardPlaces).toEqual([place(4)])
    expect(work.touchedFiles).toMatchObject([
      { path: 'cart.ts', version: 'v1', told: { version: 'v4', atMs: 40 } },
    ])
    expect(succeeded(await receive(fact), 'the same again')).toEqual({
      ...(receipt as object),
      recovered: true,
    })
    expect(await receive(told('another', { changes: [change('c5')] }))).toMatchObject({
      failure: { kind: 'changed' },
    })
    expect((await s.read()).pending.filter(each => each.startsWith('oc_'))).toEqual([input])
  })

  it('is refused, though the place is the same, where the file was told of after it was asked about', async () => {
    const { s, receive } = await working()
    const at4 = { from: [place(4)] }
    const next = (version: string, atMs: number, askedMs: number) =>
      told(version, {
        ...at4,
        marks: [{ ...mark(version, atMs), askedMs }],
        changes: [change(`found ${version}`)],
      })
    succeeded(await receive(told('first')), 'told')
    succeeded(await receive(next('v6', 60, 40)), 'told how it is by then')
    expect(await receive(next('v5', 70, 40))).toMatchObject({ failure: { kind: 'changed' } })
    succeeded(await receive(next('v7', 80, 60)), 'asked about since')
    const work = await s.read()
    expect(work.touchedFiles).toMatchObject([{ told: { version: 'v7' } }])
    expect(work.pending.filter(each => each.startsWith('oc_'))).toHaveLength(3)
  })

  it('is no open work of a session whose Run ended before it was taken', async () => {
    const { s, receive } = await working()
    const fact = told('first')
    succeeded(await receive(fact), 'told')
    const work = await s.read()
    const input = othersChangedInput(work.session, fact)
    expect(openWork(work).pending).toContain(input)
    expect(openWork({ ...work, run: { kind: 'idle' } as never }).pending).not.toContain(input)
  })

  it('moves the place on without an input when there is nothing to tell', async () => {
    const { s, receive } = await working()
    const before = (await s.read()).pending
    succeeded(await receive(told('first', { changes: [], marks: [], reminder: null })), 'moved on')
    const work = await s.read()
    expect(work.pending).toEqual(before)
    expect(work.heardPlaces).toEqual([place(4)])
  })

  it('keeps a place for each instance: news of one moves no other, and is taken though another moved on', async () => {
    const { s, receive } = await working()
    const docs = { workspace: 'wsp_2', instance: 'wsi_2' }
    const seen = { kind: 'seen', atMs: 1, path: 'cart.ts', version: 'v1', stamp: null } as const
    await receive({
      kind: 'files-touched',
      producer: { kind: 'tool', call: 'call-2' },
      source: evidence('docs touched'),
      fileTouches: [{ ...docs, files: [seen] }],
    })
    succeeded(await receive(told('shop')), 'told of the shop')
    const ofDocs = told('docs', {
      heard: [{ ...docs, position: 9 }],
      marks: [{ ...mark('d9', 90), ...docs }],
      changes: [{ ...change('d9'), ...docs }],
    })
    succeeded(await receive(ofDocs), 'told of the docs')
    const work = await s.read()
    expect(work.heardPlaces).toEqual([place(4), { ...docs, position: 9 }])
    expect(
      work.touchedFiles?.map(({ instance, told: known }) => [instance, known?.version]),
    ).toEqual([
      [at.instance, 'v4'],
      [docs.instance, 'd9'],
    ])
    expect(await receive(told('shop again', { changes: [change('c5')] }))).toMatchObject({
      failure: { kind: 'changed' },
    })
  })

  it('is not taken by a session that does not work, nor by an archived one', async () => {
    const { s, receive } = await resting()
    expect(await receive(told('first'))).toMatchObject({ failure: { kind: 'invalid' } })
    succeeded(
      await s.commit({
        kind: 'control',
        input: { ...s.base, operation: operationId('archive'), intent: { kind: 'archive' } },
      }),
      'archive',
    )
    expect(await receive(told('second'))).toMatchObject({ failure: { kind: 'archived' } })
    expect((await s.read()).heardPlaces).toBeUndefined()
  })
})

describe('a touched file', () => {
  const seen = (atMs: number, version = `v${atMs}`): FileTouch => ({
    kind: 'seen',
    atMs,
    path: 'cart.ts',
    version,
    stamp: null,
  })
  const after = (touches: readonly FileTouch[], before: readonly TouchedFile[] = []) =>
    touches.reduce<readonly TouchedFile[]>(
      (files, touch) => touchedFilesAfter(files, { ...at, files: [touch] }),
      before,
    )

  it('keeps when it was touched first, in whatever order the calls tell', () => {
    for (const order of [
      [1, 2, 3],
      [3, 2, 1],
      [2, 3, 1],
    ]) {
      const [file] = after(order.map(atMs => seen(atMs)))
      expect(file && [file.atMs, touchedSince(file)]).toEqual([3, 1])
    }
  })

  it('takes the time it was first touched along when it is moved', () => {
    const moved: FileTouch = {
      kind: 'moved',
      atMs: 5,
      from: 'cart.ts',
      path: 'shop/cart.ts',
      isDirectory: false,
      version: null,
      stamp: null,
    }
    const file = after([seen(2), moved]).find(({ path }) => path === 'shop/cart.ts')
    expect(file && touchedSince(file)).toBe(2)
  })

  it('goes on counting as touched where others moved it: it is known there as it was told, and gone where it was', () => {
    const before = after([seen(1), { ...seen(3), path: 'other.ts' }])
    const gone = { ...mark('v4', 40), version: null, stamp: null, isGone: true }
    const files = toldFilesAfter(before, [
      gone,
      { ...mark('v4', 40), path: 'shop.ts', from: 'cart.ts' },
      { ...mark('v4', 40), path: 'far.ts', from: 'never-touched.ts' },
    ])
    expect(files.map(file => [file.path, touchedSince(file), lastKnownOf(file)])).toMatchObject([
      ['cart.ts', 1, { isGone: true }],
      ['other.ts', 3, { version: 'v3' }],
      ['shop.ts', 1, { isGone: false, version: 'v4' }],
    ])
    const again = toldFilesAfter(files, [
      { ...gone, path: 'shop.ts', atMs: 50 },
      { ...mark('v5', 50), from: 'shop.ts' },
    ])
    expect(again.map(file => [file.path, lastKnownOf(file).version])).toEqual([
      ['cart.ts', 'v5'],
      ['other.ts', 'v3'],
      ['shop.ts', null],
    ])
    const many = after(Array.from({ length: 1_000 }, (_, n) => ({ ...seen(n + 1), path: `${n}` })))
    const moved = toldFilesAfter(many, [{ ...mark('v4', 2_000), path: 'to', from: '5' }])
    expect([moved.length, moved.at(-1)?.path, moved[0]?.path]).toEqual([1_000, 'to', '1'])
  })

  it('is known as it was told until it is touched again', () => {
    const files = toldFilesAfter(after([seen(1)]), [mark('v4', 40)])
    expect(files.map(lastKnownOf)).toMatchObject([{ version: 'v4', isGone: false }])
    expect(after([seen(30)], files).map(lastKnownOf)).toMatchObject([{ version: 'v4' }])
    expect(after([seen(50)], files).map(lastKnownOf)).toMatchObject([{ version: 'v50' }])
    expect(toldFilesAfter(after([seen(50)]), [mark('v4', 40)]).map(lastKnownOf)).toMatchObject([
      { version: 'v50' },
    ])
  })
})
