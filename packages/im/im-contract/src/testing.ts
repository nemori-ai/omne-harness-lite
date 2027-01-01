import { deepStrictEqual, ok } from 'node:assert/strict'
import type { CardFace, Press } from './card.ts'
import type { Heard, Place } from './heard.ts'
import type { AccountAccess, ImLink, ImProvider, LinkInput } from './provider.ts'
import { listensTo } from './pulling.ts'

/** One platform as its provider meets it, with what goes wrong there made to happen. */
export type PlatformWorld = Readonly<{
  provider: ImProvider
  access: AccountAccess
  group: Place
  speak(text: string): Promise<void>
  /** The platform tells of the last word once more, as after an acknowledgement that got lost. */
  repeats(): Promise<void>
  /** The connection breaks, and nobody can link until the function that is given back is called. */
  goesAway(): () => void
  meets(what: 'answer-lost' | 'too-soon' | 'refused'): void
  sent(): Promise<readonly string[]>
  links(): number
  /** Where cards have buttons: one person, what their talk shows, and that person pressing a button there. */
  cards?: Readonly<{
    person: string
    shows(message: string): Promise<Readonly<{ text: string; buttons: readonly string[] }>>
    press(message: string, value: string): Promise<void>
  }>
  close(): Promise<void>
}>
export type ProviderCase = Readonly<{ name: string; run(world: PlatformWorld): Promise<void> }>

const WAIT_MS = 9_000
async function until(holds: () => boolean, what: string): Promise<void> {
  const end =
    /* wall-clock: operation-timing -- how long a case waits for its platform */ Date.now() +
    WAIT_MS
  while (!holds()) {
    ok(
      /* wall-clock: operation-timing -- how long a case waits for its platform */ Date.now() < end,
      `in time: ${what}`,
    )
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** The other side of a provider: writes down once by id, and remembers how far it came. */
function book() {
  const heard = new Map<string, Heard>()
  const presses: Press[] = []
  const kept = { cursor: null as string | null, fails: 0, linked: 0, away: 0 }
  const on: Omit<LinkInput, keyof AccountAccess | 'cursor'> = {
    async taken(one, cursor) {
      if (kept.fails > 0) {
        kept.fails -= 1
        throw new Error('it could not be written down')
      }
      if (!heard.has(one.id) && one.from.kind !== 'bot') heard.set(one.id, one)
      kept.cursor = cursor
    },
    pressed: async press => void presses.push(press),
    moved: async () => {},
    goingOn: async () => [],
    state: now => void (kept[now] += 1),
    lost: () => {},
  }
  return { kept, on, presses, texts: () => [...heard.values()].map(({ text }) => text) }
}
const linksTo = ({ provider }: Pick<PlatformWorld, 'provider'>, on: LinkInput): Promise<ImLink> =>
  listensTo(provider, on, {
    everyMs: 50,
    atMostMs: 200,
    after(delayMs, fire) {
      const handle = setTimeout(fire, delayMs)
      return () => clearTimeout(handle)
    },
  })
const saysIn = (texts: readonly string[], word: string): number =>
  texts.filter(text => text.includes(word)).length

const sending = ({ access, group }: PlatformWorld, id: string, text: string) => ({
  ...access,
  id,
  text,
  to: { place: group, person: null, topic: null },
})

const FACE: CardFace = {
  text: `发给 <@U1> & *大家*：\n${'这是很长的一段话。'.repeat(400)}`,
  buttons: [
    { value: 'm1:yes', label: '好', isMain: true },
    { value: 'm1:no', label: '不好', isMain: false },
  ],
}

/** What every platform has to keep, whoever wrote its provider. */
export const PROVIDER_CASES: readonly ProviderCase[] = [
  {
    name: 'a word told twice is one word',
    async run({ provider, access, speak, repeats }) {
      const { on, texts } = book()
      const link = await linksTo({ provider }, { ...access, ...on, cursor: null })
      await speak('once')
      await until(() => saysIn(texts(), 'once') === 1, 'the word is heard')
      await repeats()
      await pause(100)
      deepStrictEqual(saysIn(texts(), 'once'), 1)
      await link.close()
    },
  },
  {
    name: 'a word that could not be written down comes again',
    async run({ provider, access, speak }) {
      const { on, texts, kept } = book()
      const link = await linksTo({ provider }, { ...access, ...on, cursor: null })
      kept.fails = 1
      await speak('kept')
      await until(() => saysIn(texts(), 'kept') === 1, 'the word comes again')
      await link.close()
    },
  },
  {
    name: 'it links again by itself, and what was said meanwhile is not lost',
    async run({ provider, access, speak, goesAway }) {
      const { on, texts, kept } = book()
      const link = await linksTo({ provider }, { ...access, ...on, cursor: null })
      await speak('before')
      await until(() => saysIn(texts(), 'before') === 1, 'the word before')
      const comesBack = goesAway()
      await speak('meanwhile')
      await until(() => kept.away >= 1, 'it knows that it is away')
      comesBack()
      await until(() => kept.linked >= 2, 'it is linked again')
      await until(() => saysIn(texts(), 'meanwhile') === 1, 'the word said meanwhile')
      deepStrictEqual(saysIn(texts(), 'before'), 1)
      await link.close()
    },
  },
  {
    name: 'one that starts from a place hears what came after it',
    async run({ provider, access, speak }) {
      const first = book()
      const link = await linksTo({ provider }, { ...access, ...first.on, cursor: null })
      await speak('before')
      await until(() => saysIn(first.texts(), 'before') === 1, 'the word before')
      await link.close()
      await speak('while nobody listened')
      const second = book()
      const { cursor } = first.kept
      const again = await linksTo({ provider }, { ...access, ...second.on, cursor })
      await until(() => saysIn(second.texts(), 'while nobody listened') === 1, 'the word after')
      await again.close()
    },
  },
  {
    name: 'a message is there once, and says where it is',
    async run(world) {
      const answer = await world.provider.send(sending(world, 'n1', 'sent'))
      deepStrictEqual(answer.kind, 'sent')
      deepStrictEqual(saysIn(await world.sent(), 'sent'), 1)
    },
  },
  {
    name: 'a lost answer is not known, is not sent again, and can be found',
    async run(world) {
      const { provider } = world
      const since =
        /* wall-clock: observation-time -- when a message was given, as its sender reads it */ new Date().toISOString()
      world.meets('answer-lost')
      const input = sending(world, 'n2', 'where did it go')
      deepStrictEqual((await provider.send(input)).kind, 'unknown')
      await pause(300)
      deepStrictEqual(saysIn(await world.sent(), 'where did it go'), 1)
      for (const byText of provider.about.carriesId ? [false, true] : [true])
        deepStrictEqual((await provider.find({ ...input, since, byText })).kind, 'found')
    },
  },
  {
    name: 'told to come later, or refused, nothing went and nothing goes by itself',
    async run(world) {
      const { provider } = world
      world.meets('too-soon')
      const soon = await provider.send(sending(world, 'n3', 'too soon'))
      ok(soon.kind === 'too-soon' && soon.afterMs > 0)
      world.meets('refused')
      deepStrictEqual((await provider.send(sending(world, 'n4', 'refused'))).kind, 'refused')
      await pause(300)
      deepStrictEqual(await world.sent(), [])
      const looked = await provider.find({
        ...sending(world, 'n3', 'too soon'),
        since:
          /* wall-clock: observation-time -- when a message was given, as its sender reads it */ new Date().toISOString(),
        byText: false,
      })
      deepStrictEqual(looked.kind, 'not-there')
    },
  },
  {
    name: 'an id says which group it is, and one that means nothing says nobody',
    async run({ provider, access, group }) {
      const known = await provider.people({ ...access, find: { id: group.id } })
      ok(known.kind === 'read')
      deepStrictEqual([known.people, known.groups.map(({ id }) => id)], [[], [group.id]])
      const nobody = await provider.people({ ...access, find: { id: 'nobody' } })
      deepStrictEqual(nobody, { kind: 'read', people: [], groups: [] })
    },
  },
  {
    name: 'a card shows all of its words, a button says who pressed what and where, and a card can be closed',
    async run({ provider, access, cards }) {
      if (cards === undefined) return deepStrictEqual(provider.about.buttons, false)
      const { on, presses } = book()
      const link = await linksTo({ provider }, { ...access, ...on, cursor: null })
      const answer = await provider.card?.({
        ...access,
        id: 'c1',
        person: cards.person,
        face: FACE,
      })
      ok(answer?.kind === 'sent')
      deepStrictEqual(await cards.shows(answer.id), { text: FACE.text, buttons: ['好', '不好'] })
      await cards.press(answer.id, 'm1:no')
      await until(() => presses.length === 1, 'the press is told of')
      deepStrictEqual(presses, [
        {
          from: cards.person,
          place: { id: answer.place, kind: 'private' },
          on: answer.id,
          value: 'm1:no',
        },
      ])
      const closed = { text: `${FACE.text}\n定了`, buttons: [] }
      await provider.recard?.({ ...access, message: answer.id, face: closed })
      deepStrictEqual(await cards.shows(answer.id), closed)
      await link.close()
    },
  },
  {
    name: 'closed, it holds no connection and hears nothing more',
    async run({ provider, access, speak, links }) {
      const { on, texts } = book()
      const link = await linksTo({ provider }, { ...access, ...on, cursor: null })
      deepStrictEqual(links(), 1)
      await link.close()
      await until(() => links() === 0, 'the connection is gone')
      await speak('after')
      await pause(100)
      deepStrictEqual(texts(), [])
    },
  },
]
