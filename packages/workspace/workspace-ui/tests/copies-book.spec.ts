import { afterEach, describe, expect, it, vi } from 'vitest'
import { CopiesBook, type CopiesClient } from '../src/model/copies-book.ts'
import type { ObservingPorts } from '../src/model/observing.ts'
import { crewWorld, SHOP } from './fixtures/crew-beside.tsx'
import { settle, tenant } from './fixtures/fake-files.ts'

const quiet: ObservingPorts = { after: () => () => undefined, foreground: () => () => undefined }
const at = { tenant, workspace: SHOP.workspace }

afterEach(() => void vi.unstubAllGlobals())

function setup(ports = quiet) {
  const world = crewWorld()
  const client = { ...world.fake.calls, observe: world.fake.observe } as unknown as CopiesClient
  const book = new CopiesBook(client, ports)
  /** The next answer to this is held back until it goes, as it was when it was asked for. */
  const slow = (operation: 'list-copies' | 'list-landings' | 'look-at-copy') => {
    const real = client[operation] as (body: unknown) => Promise<unknown>
    let count = 0
    const held = Promise.withResolvers<void>()
    Object.assign(client, {
      [operation]: async (body: unknown) => {
        const isHeld = (count += 1) === 1
        const answer = await real(body)
        if (isHeld) await held.promise
        return answer
      },
    })
    return { go: held.resolve, asked: () => count }
  }
  const rest = async () => {
    for (let round = 0; round < 20; round += 1) await settle()
  }
  const asked = (operation: string) =>
    world.fake.asked.filter(each => each.operation === operation).length
  return { ...world, book, rest, asked, slow }
}

it('two that look at one workspace share one observation, and the last to go ends it', async () => {
  const { book, fake, rest } = setup()
  const stops = [book.watch(at), book.watch(at, SHOP.source)]
  await rest()
  expect(fake.observers()).toBe(1)
  stops[0]!()
  stops[0]!()
  expect(fake.observers()).toBe(1)
  stops[1]!()
  await rest()
  expect(fake.observers()).toBe(0)
})

it('all copies that are not closed are read, over as many pages as they take', async () => {
  const { book, fake, rest } = setup()
  for (let count = 0; count < 70; count += 1) fake.copy({ name: String(count) })
  book.watch(at)
  await rest()
  const read = book.copies(at)
  expect(read.kind === 'read' && read.value.copies.length).toBe(70)
})

const countOf = (book: CopiesBook, of = 0) => {
  const read = book.copies(at)
  if (read.kind !== 'read') return read.kind
  const look = book.look(at, read.value.copies[of]!)
  if (look.kind !== 'read') return look.kind
  const { left } = look.value
  return left.kind === 'read' ? `${String(left.count)}${look.behind === null ? '' : ' old'}` : null
}
const leaves = (count: number) => ({ left: { kind: 'read', count, files: [] } }) as const

it('how a copy is on the disk is asked for once, however many ask, until something was heard', async () => {
  const { book, fake, rest, asked } = setup()
  const id = fake.copy({ name: '税' })
  fake.look(id, leaves(2))
  book.watch(at)
  await rest()
  expect(countOf(book)).toBe('unread')
  countOf(book)
  await rest()
  expect([countOf(book), countOf(book), asked('look-at-copy')]).toEqual(['2', '2', 1])
  fake.look(id, leaves(5))
  fake.tell()
  await rest()
  countOf(book)
  await rest()
  expect([countOf(book), asked('look-at-copy')]).toEqual(['5', 2])
})

it('for one who does not watch the workspace nothing is asked of the disk', async () => {
  const { book, fake, rest, asked } = setup()
  fake.copy({ name: '税' })
  book.watch(at)()
  await rest()
  expect([countOf(book), asked('look-at-copy')]).toEqual(['unread', 0])
})

it('files the agent writes are counted for whoever comes to look, and once they are back at the window', async () => {
  let back: () => void = () => undefined
  const { book, fake, rest } = setup({
    after(delay, run) {
      if (delay < 100) run()
      return () => undefined
    },
    foreground: seen => ((back = seen), () => undefined),
  })
  const id = fake.copy({ name: '税' })
  book.watch(at)
  await rest()
  countOf(book)
  await rest()
  expect(countOf(book)).toBe('0')
  const heard = vi.fn()
  book.told.subscribe(heard)
  fake.look(id, leaves(3))
  book.watch(at)
  expect(heard).toHaveBeenCalled()
  countOf(book)
  await rest()
  expect(countOf(book)).toBe('3')
  fake.look(id, leaves(4))
  back()
  await rest()
  countOf(book)
  await rest()
  expect(countOf(book)).toBe('4')
})

describe('while somebody looks', () => {
  function ticking() {
    let tick: () => void = () => undefined
    const world = setup({
      after(delay, run) {
        if (delay === 10_000) tick = run
        return () => undefined
      },
      foreground: () => () => undefined,
    })
    const pass = async () => {
      tick()
      await world.rest()
    }
    return { ...world, pass }
  }
  /** As a page does: it asks again for what it shows whenever it is told of anything. */
  const page = (book: CopiesBook, shown: readonly number[]) =>
    book.told.subscribe(() => shown.forEach(each => countOf(book, each)))

  it('a copy under way is read again every ten seconds, one that is done is not', async () => {
    const { book, fake, rest, asked, pass } = ticking()
    const done = fake.copy({ name: '运费', stage: { kind: 'done', landed: null } })
    const id = fake.copy({ name: '税' })
    page(book, [0, 1])
    book.watch(at)
    await rest()
    expect(asked('look-at-copy')).toBe(2)
    fake.look(id, leaves(7))
    fake.look(done, leaves(9))
    await pass()
    expect(asked('look-at-copy')).toBe(3)
    expect([countOf(book, 0), countOf(book, 1)].toSorted()).toEqual(['0', '7'])
  })

  it('one nobody shows any more is not read again, nor any while the window is hidden', async () => {
    const { book, fake, rest, asked, pass } = ticking()
    fake.copy({ name: '税' })
    const leave = page(book, [0])
    book.watch(at)
    await rest()
    vi.stubGlobal('document', { visibilityState: 'hidden' })
    await pass()
    expect(asked('look-at-copy')).toBe(1)
    vi.unstubAllGlobals()
    leave()
    await pass()
    await pass()
    expect(asked('look-at-copy')).toBe(1)
  })

  it('one that could not be read keeps what was read, says so, and is read again', async () => {
    const { book, fake, rest, asked, pass } = ticking()
    const id = fake.copy({ name: '税', stage: { kind: 'done', landed: null } })
    fake.look(id, leaves(5))
    page(book, [0])
    book.watch(at)
    await rest()
    fake.answers('look-at-copy', { outcome: 'basis-unavailable' })
    fake.tell()
    await rest()
    expect([countOf(book), asked('look-at-copy')]).toEqual(['5 old', 2])
    await pass()
    expect([countOf(book), asked('look-at-copy')]).toEqual(['5', 3])
  })

  it('while any is under way all are read again: its session tells what nothing is heard of', async () => {
    const { book, fake, rest, asked, pass } = ticking()
    fake.copy({ name: '税', session: null })
    book.watch(at)
    await rest()
    const [copy] = fake.copies()
    if (copy?.kind !== 'own') throw new TypeError('no copy')
    const session = { session: 'ses_1', dispatchedBy: null, callId: null, isArchived: false }
    const over = { ...copy, session, stage: { kind: 'done', landed: null } } as const
    for (let time = 0; time < 2; time += 1)
      fake.answers('list-copies', {
        outcome: 'succeeded',
        body: { copies: [over], next: null, support: { kind: 'supported' } },
      })
    const before = asked('list-copies')
    await pass()
    const read = book.copies(at)
    expect(read.kind === 'read' && read.value.copies[0]).toMatchObject({
      session,
      stage: over.stage,
    })
    await pass()
    expect(asked('list-copies')).toBe(before + 1)
  })

  it('one that is slow to answer is not asked a second time meanwhile', async () => {
    const { book, fake, rest, pass, slow } = ticking()
    fake.copy({ name: '税' })
    page(book, [0])
    const answer = slow('look-at-copy')
    book.watch(at)
    await rest()
    for (let round = 0; round < 3; round += 1) await pass()
    expect(answer.asked()).toBe(1)
    answer.go()
  })
})

describe('an answer that comes late never covers a later one', () => {
  it('of what landed, read again after a press', async () => {
    const { book, crew, fake, rest, slow } = setup()
    crew.through('coupon-landed')
    book.watch(at, SHOP.source)
    await rest()
    const late = slow('list-landings')
    void book.readAgain(at, SHOP.source)
    await rest()
    fake.stand(crew.landings.coupon, { kind: 'out', atMs: 1, untilMs: 9e15 })
    await rest()
    late.go()
    await rest()
    const read = book.landings(at, SHOP.source)
    expect(read.kind === 'read' && read.value.landings[0]?.standing.kind).toBe('out')
  })

  it('of the copies, by one who left and came back', async () => {
    const { book, crew, rest, slow } = setup()
    crew.through('dispatched')
    const late = slow('list-copies')
    book.watch(at)()
    await rest()
    crew.through('coupon-landed')
    book.watch(at)
    await rest()
    late.go()
    await rest()
    const read = book.copies(at)
    expect(
      read.kind === 'read' && read.value.copies.map(copy => copy.kind === 'own' && copy.stage.kind),
    ).toContain('done')
  })

  it('of the copies, read again by hand', async () => {
    const { book, fake, rest, slow } = setup()
    fake.copy({ name: '税' })
    book.watch(at)
    await rest()
    const late = slow('list-copies')
    void book.readCopiesAgain(at)
    await rest()
    fake.copy({ name: '运费' })
    await rest()
    late.go()
    await rest()
    const read = book.copies(at)
    expect(read.kind === 'read' && read.value.copies).toHaveLength(2)
  })

  it('and what was read on of what landed stays when all of it is read again', async () => {
    const { book, fake, rest, slow } = setup()
    const id = fake.copy({ name: '税' })
    for (let count = 0; count < 70; count += 1)
      fake.land(id, { [`${String(count)}.ts`]: ['a', 'b'] })
    book.watch(at, SHOP.source)
    await rest()
    const length = () => {
      const read = book.landings(at, SHOP.source)
      return read.kind === 'read' ? read.value.landings.length : 0
    }
    const first = length()
    expect(first).toBe(50)
    const pages = fake.asked.filter(({ operation }) => operation === 'list-landings')
    expect(pages.some(({ body }) => (body as { after?: number }).after !== undefined)).toBe(false)
    const late = slow('list-landings')
    void book.readAgain(at, SHOP.source)
    void book.readMore(at, SHOP.source)
    await rest()
    late.go()
    await rest()
    expect(length()).toBeGreaterThan(first)
  })
})

it('what was read stays when nobody looks, and is there at once for the next who does', async () => {
  const { book, crew, rest } = setup()
  crew.through('dispatched')
  book.watch(at)()
  await rest()
  expect(book.copies(at).kind).toBe('read')
  book.watch(at)
  expect(book.copies(at).kind).toBe('read')
})

it('workspaces nobody looks at any more are kept for the last twenty only', async () => {
  const { book, rest } = setup()
  const of = (index: number) => ({ tenant, workspace: `wsp_${String(index + 1)}` })
  for (let index = 0; index < 30; index += 1) book.watch(of(index))()
  await rest()
  const known = Array.from({ length: 30 }, (_, index) => book.copies(of(index)).kind !== 'unread')
  expect(known.filter(Boolean)).toHaveLength(20)
  expect(known.slice(-20).every(Boolean)).toBe(true)
})

it('a read that fails after one that did not leaves what was read, and says it may be old', async () => {
  const { book, crew, fake, rest } = setup()
  crew.through('coupon-landed')
  book.watch(at, SHOP.source)
  await rest()
  fake.answers('list-copies', { outcome: 'basis-unavailable' })
  fake.answers('list-landings', { outcome: 'unavailable' })
  fake.tell(SHOP.source)
  await rest()
  expect(book.copies(at)).toMatchObject({ kind: 'read', behind: expect.stringContaining('旧') })
  expect(book.landings(at, SHOP.source)).toMatchObject({
    kind: 'read',
    behind: expect.stringContaining('连不上服务'),
  })
})
