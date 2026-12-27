import { expect, it } from 'vitest'
import { CopiesBook, type CopiesClient } from '../src/model/copies-book.ts'
import type { ObservingPorts } from '../src/model/observing.ts'
import { crewWorld, SHOP } from './fixtures/crew-beside.tsx'
import { settle, tenant } from './fixtures/fake-files.ts'

const quiet: ObservingPorts = { after: () => () => undefined, foreground: () => () => undefined }
const at = { tenant, workspace: SHOP.workspace }

function setup() {
  const world = crewWorld()
  const client = { ...world.fake.calls, observe: world.fake.observe } as unknown as CopiesClient
  const book = new CopiesBook(client, quiet)
  const rest = async () => {
    for (let round = 0; round < 20; round += 1) await settle()
  }
  const asked = (operation: string) =>
    world.fake.asked.filter(each => each.operation === operation).length
  return { ...world, book, rest, asked }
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

it('how a copy is on the disk is asked for once, and again only once that copy has changed', async () => {
  const { book, crew, fake, rest, asked } = setup()
  crew.through('shipping-clashes')
  book.watch(at)
  await rest()
  const look = (id: string) =>
    book.look(
      at,
      fake.copies().find(({ copy }) => copy === id)!,
    )
  const { shipping, tax } = crew.lines
  expect(look(shipping).kind).toBe('unread')
  look(shipping)
  await rest()
  expect(look(shipping)).toMatchObject({
    kind: 'read',
    value: { places: [{ path: 'src/cart.ts' }] },
  })
  fake.stage(tax, { kind: 'waiting', ahead: 0 })
  await rest()
  look(shipping)
  expect(asked('look-at-copy')).toBe(1)
  fake.change(shipping, {})
  await rest()
  expect(look(shipping).kind).toBe('read')
  expect(asked('look-at-copy')).toBe(2)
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
