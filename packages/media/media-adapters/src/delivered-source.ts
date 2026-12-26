import type { ContentReference, Custody } from '@omne-harness/media-contract'
import { quotedName } from '@omne-harness/session-contract'
import {
  mentionSourceName,
  onceAnOpening,
  type FoundGiven,
  type MentionFinding,
  type MentionGiven,
  type MentionSource,
  type ThingGiven,
} from '@omne-harness/session-cordis-contract/cordis'
import { foldName, nameMatching, nameTerms, type NameMatched } from '@omne-harness/text-search'

export const DELIVERED_MENTION_SOURCE = mentionSourceName('media.delivered')
const PAGE = 50
const UNREAD = 'the files delivered here cannot be read now'

export type DeliveredFile = Readonly<{ name: string; ref: ContentReference; atMs: number | null }>

export type DeliveredPorts<P> = Readonly<{
  /** Every one the session delivered to a person, the oldest first. Null: they cannot be read now. */
  delivered(given: MentionGiven<P>): Promise<readonly DeliveredFile[] | null>
  custody(): Pick<Custody, 'describe'> | undefined
  textOf(ref: ContentReference): string
  refOf(text: string): ContentReference | null
}>

const RANKS: Readonly<Record<NameMatched, number>> = { 'name-start': 0, name: 1, path: 2 }

/** The newest first, one for each object: delivered again, it is the later delivery. */
function byObject(
  files: readonly DeliveredFile[],
  textOf: DeliveredPorts<unknown>['textOf'],
): ReadonlyMap<string, DeliveredFile> {
  const objects = new Map<string, DeliveredFile>()
  for (const file of files.toReversed()) {
    const identity = textOf(file.ref)
    if (!objects.has(identity)) objects.set(identity, file)
  }
  return objects
}

const thingOf = (
  identity: string,
  { name, ref, atMs }: DeliveredFile,
  more: Pick<ThingGiven, 'match' | 'why'>,
): ThingGiven => ({
  identity,
  name,
  version: ref.digest,
  kind: '交付的文件',
  icon: 'file',
  ...(atMs !== null && { atMs }),
  ...more,
})

/** A page goes on after the one named last: what is delivered meanwhile comes before it and moves nothing. */
function paged(things: readonly ThingGiven[], after: string | null): FoundGiven {
  const from = after === null ? 0 : things.findIndex(({ identity }) => identity === after) + 1
  const page = things.slice(from, from + PAGE)
  const last = page.at(-1)
  return last === undefined || from + PAGE >= things.length
    ? { things: page }
    : { things: page, end: { kind: 'more', after: last.identity, stopped: 'page' } }
}

function found(
  objects: ReadonlyMap<string, DeliveredFile>,
  { words, recent, after }: MentionFinding,
): FoundGiven {
  if (words.trim() === '')
    return {
      things: recent.flatMap(({ identity, why }) => {
        const file = objects.get(identity)
        return file === undefined ? [] : [thingOf(identity, file, { why })]
      }),
    }
  const matching = nameMatching(nameTerms(words), '')
  const matched = [...objects].flatMap(([identity, file]) => {
    const match = matching(foldName(file.name))
    return match === null ? [] : [{ match, thing: thingOf(identity, file, { match }) }]
  })
  const ranked = matched.toSorted((one, other) => RANKS[one.match] - RANKS[other.match])
  return paged(
    ranked.map(({ thing }) => thing),
    after,
  )
}

/** The files a session delivered, to point at. Only what it delivered itself, of its own tenant. */
export function createDeliveredSource<P>(ports: DeliveredPorts<P>): MentionSource<P> {
  type Objects = ReadonlyMap<string, DeliveredFile>
  const opened = onceAnOpening<Objects>()
  const ofMessage = new WeakMap<MentionGiven<P>, Promise<Objects | null>>()

  const read = async (given: MentionGiven<P>): Promise<Objects | null> => {
    const files = await ports.delivered(given)
    return files === null ? null : byObject(files, ports.textOf)
  }
  const objectsOf = (given: MentionGiven<P>): Promise<Objects | null> => {
    const objects = ofMessage.get(given) ?? read(given)
    ofMessage.set(given, objects)
    return objects
  }

  /** Both are asked whatever the other answers, so that the time it takes tells no more than the answer. */
  async function look(given: MentionGiven<P>, identity: string) {
    const ref = ports.refOf(identity)
    const custody = ports.custody()
    if (custody === undefined) return 'untold'
    const [objects, described] = await Promise.all([
      objectsOf(given),
      ref === null ? null : custody.describe({ tenant: given.tenant, ref }),
    ])
    if (objects === null) return 'untold'
    const file = objects.get(identity)
    if (file === undefined || described === null) return null
    if ('ok' in described) return file
    return described.failure.kind === 'invalid-reference' ? null : 'untold'
  }

  return {
    title: '这次对话交付的',
    icon: 'file',
    async find(given, asked) {
      const isForNothing = asked.words.trim() === '' && asked.recent.length === 0
      if (asked.within !== null || isForNothing) return { things: [] }
      const objects = await opened(given, asked.opening, signal => read({ ...given, signal }))
      if (objects === null) throw new Error(UNREAD)
      return found(objects, asked)
    },
    async locate(given, at) {
      if ('path' in at) return null
      const file = await look(given, at.identity)
      if (file === 'untold') throw new Error(UNREAD)
      return file === null ? null : thingOf(at.identity, file, {})
    },
    async check(given, mention) {
      const file = await look(given, mention.identity)
      if (file === 'untold') return { kind: 'unavailable', diagnostic: UNREAD }
      return file === null
        ? { kind: 'gone' }
        : { kind: 'here', version: file.ref.digest, isChanged: false }
    },
    async write(given, { identity }) {
      const file = (await objectsOf(given))?.get(identity)
      if (file === undefined) throw new Error(UNREAD)
      const { name, ref, atMs } = file
      const when = atMs === null ? '' : `，${new Date(atMs).toISOString()} 交付`
      return `这次对话交付的文件 ${quotedName(name)}，内容引用 ${identity}，${ref.mediaType}，${ref.bytes} 字节${when}。用 \`Files\` 的 \`open\` 读它，或用 \`save\` 存成文件再用。`
    },
  }
}
