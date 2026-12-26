import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceConventionsBody, WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { describe, expect, it } from 'vitest'
import { DirectoryConventions, type Wanted } from '../src/model/directory-conventions.ts'
import { SaveNames } from '../src/model/save-names.ts'
import { KEPT, TurnedDown } from '../src/model/turned-down.ts'
import type { AccountPreferences } from '../src/ports.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { settle, tenant } from './fixtures/fake-files.ts'

type Client = ClientOf<WorkspaceProtocol>
const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const FROM = { plugin: 'obsidian-vault', version: 'sha256:1' }
const WANTED: Wanted = {
  path: 'docs',
  convention: 'obsidian-vault',
  title: 'Obsidian 库',
  from: FROM,
}
const PROPOSED = { ...WANTED, offer: '按知识库看' }
const OFFERED: WorkspaceConventionsBody = {
  declared: { kind: 'read', directories: [], total: 0 },
  proposed: [PROPOSED],
}
const DECLARED: WorkspaceConventionsBody = {
  declared: {
    kind: 'read',
    directories: [
      {
        path: 'docs',
        convention: 'obsidian-vault',
        writtenIn: 'shared',
        standing: { kind: 'in-effect', isThere: true, title: 'Obsidian 库' },
      },
    ],
    total: 1,
  },
  proposed: [],
}

function world(isServed = true) {
  const fake = createFakeClient<Client>([
    'read-conventions',
    'declare-convention',
    'query-declare-convention',
  ])
  const waits: { ms: number; run: () => void }[] = []
  const after = (ms: number, run: () => void) => {
    const wait = { ms, run }
    waits.push(wait)
    return () => void waits.splice(waits.indexOf(wait), 1)
  }
  const clock = { now: 5_000 }
  const turnedDown = new TurnedDown(after)
  const conventions = new DirectoryConventions({
    client: fake.client,
    names: new SaveNames(() => clock.now++),
    turnedDown,
    isServed: () => isServed,
    after,
  })
  const answer = async (operation: string, value: unknown) => {
    const call = await fake.next(operation)
    call.answer(value)
    await settle()
    return call.body as Record<string, unknown>
  }
  const reads = (body: WorkspaceConventionsBody) =>
    answer('read-conventions', { outcome: 'succeeded', body })
  /** The wait that is on is over. */
  const pass = async () => {
    const wait = waits.shift()
    wait?.run()
    await settle()
    return wait?.ms
  }
  return { ...fake, conventions, turnedDown, answer, reads, pass, waits }
}

async function offered() {
  const w = world()
  const looking = w.conventions.look(AT)
  await w.reads(OFFERED)
  return { ...w, looking }
}
const notCommitted = (body: object) => ({ outcome: 'not-committed', body })

describe('what the directories looked at follow', () => {
  it('is read once for however many look, with every directory that is looked at', async () => {
    const { conventions, reads, calls } = world()
    const one = conventions.look(AT)
    const other = conventions.look(AT)
    await reads({ ...OFFERED, proposed: [] })
    one.at(['.', 'docs'])
    other.at(['src', '.'])
    one.at(['.', 'docs'])
    expect(await reads({ ...OFFERED, proposed: [] })).toEqual({ ...AT, lookedAt: [] })
    expect(await reads(OFFERED)).toEqual({ ...AT, lookedAt: ['.', 'docs', 'src'] })
    expect(calls).toHaveLength(3)
    expect(conventions.of(AT).proposed.get('docs')).toEqual([PROPOSED])
    await conventions.readAgain({ ...AT, instance: 'wsi_2' })
    one.stop()
    other.stop()
    expect(conventions.of(AT).proposed.size).toBe(0)
  })

  it('of more directories than the service takes at once is read in turns, and none is left out', async () => {
    const { conventions, reads } = world()
    const looking = conventions.look(AT)
    await reads({ ...OFFERED, proposed: [] })
    const many = Array.from({ length: 450 }, (_, at) => `d${String(at)}`)
    looking.at(many)
    const asked: unknown[] = []
    for (const path of ['d1', 'd201', 'd401']) {
      const { lookedAt } = await reads({ ...OFFERED, proposed: [{ ...PROPOSED, path }] })
      asked.push(...(lookedAt as string[]))
      if (path !== 'd401') expect(conventions.of(AT).proposed.size).toBe(0)
    }
    expect(asked).toEqual(many)
    expect([...conventions.of(AT).proposed.keys()]).toEqual(['d1', 'd201', 'd401'])
  })

  it('stays as it was while it cannot be read, and is not asked of an older service', async () => {
    const { conventions, answer, looking: _ } = await offered()
    void conventions.readAgain(AT)
    await answer('read-conventions', { outcome: 'unavailable' })
    expect(conventions.of(AT).proposed.get('docs')).toEqual([PROPOSED])
    const old = world(false)
    old.conventions.look(AT)
    await settle()
    expect(old.calls).toEqual([])
  })

  it('says which file cannot be read, and then follows nothing', async () => {
    const { conventions, reads } = await offered()
    void conventions.readAgain(AT)
    const bad = { kind: 'unreadable', file: '.omne/workspace.json', reason: 'line 1' } as const
    await reads({ declared: bad, proposed: [] })
    expect(conventions.of(AT)).toMatchObject({
      unreadable: { file: '.omne/workspace.json', reason: 'line 1' },
    })
    expect(conventions.of(AT).directories.size).toBe(0)
  })
})

describe('a press', () => {
  it('is under way until it is written, and gone once what was written is read', async () => {
    const { conventions, answer, reads, calls } = await offered()
    const pressing = conventions.press(AT, WANTED)
    expect(conventions.pressAt(AT, 'docs')).toEqual({
      wanted: WANTED,
      act: 'follow',
      into: 'shared',
      aside: [],
      kind: 'under-way',
    })
    void conventions.press(AT, WANTED)
    const body = await answer('declare-convention', {
      outcome: 'succeeded',
      body: { changed: true, aside: [] },
    })
    expect(body).toEqual({
      ...AT,
      path: 'docs',
      operation: { id: expect.stringMatching(/^5000\./u), atMs: 5_000 },
      act: 'follow',
      convention: 'obsidian-vault',
      into: 'shared',
      install: FROM,
    })
    expect(conventions.pressAt(AT, 'docs')?.kind).toBe('under-way')
    await reads(DECLARED)
    await pressing
    expect(conventions.pressAt(AT, 'docs')).toBeNull()
    expect(conventions.of(AT).directories.get('docs')?.standing.kind).toBe('in-effect')
    expect(calls.filter(({ operation }) => operation === 'declare-convention')).toHaveLength(1)
  })

  it.each([
    [
      { why: 'not-installed', reason: 'disabled', detail: null },
      '「obsidian-vault」停用着。去资产里启用它，再点一次。什么都没有记。',
      false,
    ],
    [
      { why: 'not-declared', isInstalled: true, because: { kind: 'conflict' } },
      '「obsidian-vault」装上了，但没有记下：别的程序正在改 .omne/workspace.json，再点一次。',
      false,
    ],
    [
      {
        why: 'not-declared',
        isInstalled: false,
        because: { kind: 'unreadable', file: '.omne/workspace.json', reason: 'line 1' },
      },
      '没有记下：.omne/workspace.json 读不懂，没有动它。先把它改对，再点一次。',
      false,
    ],
    [
      {
        why: 'not-declared',
        isInstalled: false,
        because: { kind: 'refused', reason: 'no-access' },
      },
      '没有记下：没有写这个工作区的权限。',
      true,
    ],
    [
      { why: 'not-declared', isInstalled: false, because: { kind: 'refused', reason: 'absent' } },
      '没有记下：这个目录不在了。',
      false,
    ],
    [
      { why: 'not-declared', isInstalled: false, because: { kind: 'overridden' } },
      '没有记下：这台机器上的 .omne.local/workspace.json 另有一句，它说了算。',
      true,
    ],
  ])('that ends as %j says where it stopped', async (end, text, canGoLocal) => {
    const { conventions, answer, reads } = await offered()
    void conventions.press(AT, WANTED)
    await answer('declare-convention', notCommitted({ aside: [], ...end }))
    await reads(OFFERED)
    expect(conventions.pressAt(AT, 'docs')).toMatchObject({ kind: 'stopped', text, canGoLocal })
    void conventions.press(AT, WANTED, { act: 'follow', into: 'local' })
    expect(await answer('declare-convention', { outcome: 'unavailable' })).toMatchObject({
      into: 'local',
    })
    await reads(OFFERED)
    conventions.putAway(AT, 'docs')
    expect(conventions.pressAt(AT, 'docs')).toBeNull()
  })

  it('takes a name the service takes when its clock is behind', async () => {
    const { conventions, answer } = await offered()
    void conventions.press(AT, WANTED)
    await answer('declare-convention', notCommitted({ why: 'ahead', nowMs: 1_000 }))
    const again = await answer('declare-convention', {
      outcome: 'succeeded',
      body: { changed: true, aside: [] },
    })
    expect((again['operation'] as { atMs: number }).atMs).toBeLessThan(1_010)
  })

  it.each([[{ outcome: 'unknown' }], [{ outcome: 'uncertain' }]])(
    'answered %j is asked about by the same body, and is written after all',
    async lost => {
      const { conventions, answer, pass } = await offered()
      void conventions.press(AT, WANTED)
      const sent = await answer('declare-convention', lost)
      expect(conventions.pressAt(AT, 'docs')).toMatchObject({ kind: 'unsure', isAsking: true })
      await pass()
      const asked = await answer('query-declare-convention', {
        outcome: 'succeeded',
        body: { kind: 'declared', aside: [] },
      })
      expect(asked).toEqual(sent)
      await answer('read-conventions', { outcome: 'succeeded', body: DECLARED })
      expect(conventions.pressAt(AT, 'docs')).toBeNull()
    },
  )

  it('of which nobody can tell stays unsure, wherever the person goes, until they ask again', async () => {
    const { conventions, answer, pass, looking } = await offered()
    void conventions.press(AT, WANTED)
    await answer('declare-convention', { outcome: 'unknown' })
    looking.stop()
    for (const ms of [500, 2_000, 6_000]) {
      expect(await pass()).toBe(ms)
      await answer('query-declare-convention', { outcome: 'unavailable' })
    }
    expect(conventions.pressAt(AT, 'docs')).toMatchObject({ kind: 'unsure', isAsking: false })
    void conventions.askAgain(AT, 'docs')
    await answer('query-declare-convention', {
      outcome: 'succeeded',
      body: { kind: 'not-declared', isInstalled: true, aside: [] },
    })
    expect(conventions.pressAt(AT, 'docs')).toMatchObject({
      kind: 'stopped',
      text: '「obsidian-vault」装上了，还没有记下。再点一次。',
    })
  })
})

describe('taking it back', () => {
  const UNDO = { ...WANTED, from: null }
  const HOW = { act: 'withdraw', into: 'shared' } as const

  async function takenBack() {
    const w = world()
    w.conventions.look(AT)
    await w.reads(DECLARED)
    void w.conventions.press(AT, UNDO, HOW)
    const body = await w.answer('declare-convention', {
      outcome: 'succeeded',
      body: { changed: true, aside: [] },
    })
    expect(body).toMatchObject({ ...HOW, install: null })
    return w
  }
  const docs = { at: AT, path: 'docs', convention: 'obsidian-vault' }

  it('counts as turned down only where the directory still looks like it', async () => {
    const like = await takenBack()
    await like.reads(OFFERED)
    expect(like.turnedDown.has(docs)).toBe(true)
    const unlike = await takenBack()
    await unlike.reads({ ...OFFERED, proposed: [] })
    expect(unlike.turnedDown.has(docs)).toBe(false)
  })

  it('counts as turned down while it cannot be read what it looks like, and claims nothing of the files', async () => {
    const w = await takenBack()
    await w.answer('read-conventions', { outcome: 'unavailable' })
    expect(w.turnedDown.has(docs)).toBe(true)
    expect(w.conventions.pressAt(AT, 'docs')).toBeNull()
  })
})

describe('what a person does not want to be asked again', () => {
  const docs = { at: AT, path: 'docs', convention: 'obsidian-vault' }

  /** An account that others write to as well. */
  function account(value: string | null = null) {
    const kept = { value, revision: 1, isDown: false }
    const keeper: AccountPreferences = {
      async read() {
        if (kept.isDown) return { kind: 'failed', why: 'down' }
        return { kind: 'read', value: kept.value, revision: String(kept.revision) }
      },
      async write(_name, next, expected) {
        if (expected !== String(kept.revision))
          return { kind: 'conflict', revision: String(kept.revision) }
        kept.value = next
        kept.revision += 1
        return { kind: 'written', revision: String(kept.revision) }
      },
    }
    return { kept, keeper }
  }
  async function of(keeper: AccountPreferences) {
    const waits: (() => void)[] = []
    const down = new TurnedDown((_ms, run) => (waits.push(run), () => undefined))
    down.follow(keeper)
    const wasKnown = down.has(docs)
    await settle()
    return { down, waits, wasKnown }
  }

  it('is not known until the account is read, and is the same on another device', async () => {
    const { keeper } = account()
    const { down, wasKnown } = await of(keeper)
    expect(wasKnown).toBeNull()
    expect(down.has(docs)).toBe(false)
    down.add(docs)
    expect(down.has(docs)).toBe(true)
    await settle()
    const other = await of(keeper)
    expect(other.down.has(docs)).toBe(true)
    for (const apart of [
      { ...docs, path: '.' },
      { ...docs, convention: 'file-drive' },
      { ...docs, at: { ...AT, instance: 'wsi_2' } },
    ])
      expect(other.down.has(apart)).toBe(false)
    other.down.takeBack(docs)
    await settle()
    expect((await of(keeper)).down.has(docs)).toBe(false)
  })

  it('is put to what another device kept meanwhile, and the oldest beyond so many go', async () => {
    const { keeper, kept } = account()
    const one = await of(keeper)
    const other = await of(keeper)
    one.down.add({ ...docs, path: 'a' })
    await settle()
    other.down.add({ ...docs, path: 'b' })
    await settle()
    const both = (await of(keeper)).down
    expect([both.has({ ...docs, path: 'a' }), both.has({ ...docs, path: 'b' })]).toEqual([
      true,
      true,
    ])
    for (let at = 0; at < KEPT; at += 1) other.down.add({ ...docs, path: `d${String(at)}` })
    await settle()
    const { rows } = JSON.parse(kept.value ?? '') as { rows: unknown[] }
    expect(rows).toHaveLength(KEPT)
    expect((await of(keeper)).down.has({ ...docs, path: 'a' })).toBe(false)
  })

  it('is tried again later when the account cannot be reached, and holds here meanwhile', async () => {
    const { keeper, kept } = account()
    const { down, waits } = await of(keeper)
    kept.isDown = true
    down.add(docs)
    await settle()
    expect(down.has(docs)).toBe(true)
    expect(kept.value).toBeNull()
    kept.isDown = false
    waits.at(-1)?.()
    await settle()
    expect((await of(keeper)).down.has(docs)).toBe(true)
  })
})
