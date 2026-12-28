import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCopies } from '@omne-harness/workspace'
import type { InstanceAt } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { ALICE, filesOf, git, line, put, TERMS, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
let root: string
let at: InstanceAt
let fee: Awaited<ReturnType<World['copyOf']>>

async function setUp(kind: 'shop' | 'plain') {
  here = await world()
  lines = linesOf(here)
  ;({ root, at } = await here[kind]())
  fee = await here.copyOf('fee', at)
  await put(fee.directory, { 'fee.ts': 'fee\n' })
}
afterEach(() => here.clear())

const stands = async () => {
  const answer = await here.service.stands(ALICE, line('fee'))
  return answer.kind === 'read' ? answer.copies[0]! : answer.kind
}
const stopOf = async (at: InstanceAt) => {
  const finished = await lines.land('fee', at)
  if (finished.kind !== 'ended' || finished.end.kind !== 'stopped')
    throw new Error(JSON.stringify(finished))
  return finished.end.stop
}

describe('a round in a copy that cannot be read ends all the same, and says why', () => {
  it('for its source is away, and with it the repository of the copy', async () => {
    await setUp('shop')
    await rename(root, `${root}-away`)
    expect(await stopOf(at)).toMatchObject({ kind: 'source-gone' })
    expect(await stands()).toMatchObject({
      copy: { state: { kind: 'open' }, why: { kind: 'source-gone' } },
      left: { unread: expect.any(String) },
    })
    await rename(`${root}-away`, root)
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'landed' } })
    expect(await filesOf(root)).toHaveProperty(['fee.ts'])
  })

  it('for its directory is gone', async () => {
    await setUp('plain')
    await rm(fee.directory, { recursive: true })
    expect(await stopOf(at)).toMatchObject({ kind: 'copy-gone' })
    expect(await stands()).toMatchObject({ copy: { why: { kind: 'copy-gone' } } })
  })

  it('for somebody made a repository in it', async () => {
    await setUp('plain')
    await mkdir(join(fee.directory, 'sub'))
    await git(join(fee.directory, 'sub'), 'init', '--quiet')
    expect(await stopOf(at)).toMatchObject({ kind: 'unsupported', reason: expect.any(String) })
    expect(await stands()).toMatchObject({ copy: { why: { kind: 'unsupported' } } })
  })

  it('for nothing records it, once that has been so for long', async () => {
    await setUp('shop')
    here.unreadable.add(fee.directory)
    await lines.finish('fee', 'one')
    const landings = here.landings()
    expect((await lines.work(at, landings)).at(-1)).toEqual({ kind: 'hindered', reason: 'busy' })
    here.clock.now += TERMS.awayMs
    await lines.work(at, landings)
    expect((await lines.finish('fee', 'one')).copies).toMatchObject([
      { finished: { end: { kind: 'stopped', stop: { kind: 'copy-away', reason: 'busy' } } } },
    ])
  })

  it('but not with a line of the marks still in it, though it could be read only after it was asked', async () => {
    await setUp('shop')
    await put(root, { 'fee.ts': 'theirs\n' })
    expect(await lines.land('fee', at)).toMatchObject({ end: { rework: { kind: 'clashing' } } })
    await put(fee.directory, { 'fee.ts': 'fee\n=======\ntheirs\n' })
    here.unreadable.add(fee.directory)
    await lines.finish('fee', 'unread')
    here.unreadable.clear()
    await lines.work(at)
    expect((await lines.finish('fee', 'unread')).copies).toMatchObject([
      { finished: { end: { kind: 'sent-back', rework: { kind: 'markers-left' } } } },
    ])
    expect(await filesOf(root)).toMatchObject({ 'fee.ts': 'theirs\n' })
  })
})

describe('how a line stands is told, though nothing says why its copy cannot be read', () => {
  it('at once where it is not there any more, and never as one with no changes', async () => {
    await setUp('plain')
    await rm(fee.directory, { recursive: true })
    expect(await stands()).toMatchObject({
      copy: { state: { kind: 'open' }, why: null },
      left: { unread: expect.any(String) },
    })
    expect(await here.service.look(ALICE, fee.copy)).toMatchObject({
      changes: { unread: expect.any(String) },
    })
    expect(await here.service.discard(ALICE, fee.copy)).toMatchObject({ kind: 'closed' })
    expect(await stands()).toMatchObject({ left: { unread: expect.any(String) } })
    expect(await here.service.look(ALICE, fee.copy)).toMatchObject({
      changes: { unread: expect.any(String) },
    })
  })

  it('but not of one that has landed and gone between the two looks', async () => {
    await setUp('plain')
    await lines.land('fee', at)
    const { store } = here.deps
    const copiesFor: typeof store.copiesFor = async (...asked) => {
      const read = await store.copiesFor(...asked)
      await here.service.tidy()
      return read
    }
    const service = createCopies({ ...here.deps, store: { ...store, copiesFor } })
    expect(await service.stands(ALICE, line('fee'))).toMatchObject({
      copies: [
        {
          copy: { state: { kind: 'closed' } },
          landed: { files: { count: 1 } },
          left: { count: 0 },
        },
      ],
    })
  })

  it('after a while where it may be read again', async () => {
    await setUp('shop')
    here.unreadable.add(fee.directory)
    expect(await stands()).toBe('unavailable')
    here.clock.now += TERMS.awayMs - 1
    expect(await stands()).toBe('unavailable')
    here.clock.now += 1
    expect(await stands()).toMatchObject({ left: { unread: 'busy' } })
    here.unreadable.clear()
    expect(await stands()).toMatchObject({ left: { count: 1 } })
    here.unreadable.add(fee.directory)
    expect(await stands()).toBe('unavailable')
  })
})
