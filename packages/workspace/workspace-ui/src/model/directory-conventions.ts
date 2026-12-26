import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceConventionHereBody,
  WorkspaceConventionProposalBody,
  WorkspaceConventionsBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import type { WatchedInstance } from './file-watch.ts'
import { Listeners } from './listeners.ts'
import { oneAtATime } from './one-at-a-time.ts'
import { writeNameOf, type SaveNames } from './save-names.ts'
import type { TurnedDown } from './turned-down.ts'
import {
  canGoLocal,
  NOT_DONE,
  notDeclaredWords,
  notInstalledWords,
  stillFollowsWords,
  type Doing,
  type UnreadableFile,
} from './convention-words.ts'
import { readRefusal, unusable } from './words.ts'

type Client = Pick<
  ClientOf<WorkspaceProtocol>,
  'read-conventions' | 'declare-convention' | 'query-declare-convention'
>
type Declaration = Parameters<Client['declare-convention']>[0]
type Declared = Awaited<ReturnType<Client['declare-convention']>>

export type Proposal = WorkspaceConventionProposalBody
export type ConventionHere = WorkspaceConventionHereBody
export type KeptAside = Extract<Declared, { outcome: 'succeeded' }>['body']['aside'][number]

/** What a person asks for by a press. `from`: the plugin that has to be installed first. */
export type Wanted = Readonly<Pick<Proposal, 'path' | 'convention' | 'title' | 'from'>>

/** Where a press got to. `stopped`: it is known not to have been done, and `text` says why. `aside`: what others wrote at the same moment and was put away, which is why one that is `done` still stands here. */
export type Press = Readonly<{ wanted: Wanted; aside: readonly KeptAside[] }> &
  Doing &
  Readonly<
    | { kind: 'under-way' | 'done' }
    | { kind: 'unsure'; isAsking: boolean }
    | { kind: 'stopped'; text: string; canGoLocal: boolean }
  >

export type ConventionsRead = Readonly<{
  isRead: boolean
  directories: ReadonlyMap<string, ConventionHere>
  proposed: ReadonlyMap<string, readonly Proposal[]>
  unreadable: UnreadableFile | null
  untold: number
}>

type Held = {
  readonly at: WatchedInstance
  readonly watchers: Map<object, readonly string[]>
  readonly presses: Map<string, Press>
  readonly read: () => Promise<void>
  answer: ConventionsRead
}

const NOTHING: ConventionsRead = {
  isRead: false,
  directories: new Map(),
  proposed: new Map(),
  unreadable: null,
  untold: 0,
}
const ASK_AFTER_MS = [500, 2_000, 6_000]
const TRIES = 3
const LOOKED_AT_ONCE = 200
const FOLLOW: Doing = { act: 'follow', into: 'shared' }

const keyOf = ({ tenant, workspace, instance }: WatchedInstance): string =>
  JSON.stringify([tenant, workspace, instance])

function readOf(
  { declared }: WorkspaceConventionsBody,
  proposed: readonly Proposal[],
): ConventionsRead {
  const byPath = new Map<string, readonly Proposal[]>()
  for (const each of proposed) byPath.set(each.path, [...(byPath.get(each.path) ?? []), each])
  return declared.kind !== 'read'
    ? { ...NOTHING, isRead: true, unreadable: declared }
    : {
        isRead: true,
        directories: new Map(declared.directories.map(each => [each.path, each])),
        proposed: byPath,
        unreadable: null,
        untold: declared.total - declared.directories.length,
      }
}

export type ConventionsGiven = Readonly<{
  client: Client
  names: SaveNames
  turnedDown: TurnedDown
  isServed: () => boolean
  after: (ms: number, run: () => void) => () => void
}>

type Aside = Pick<Press, 'aside'>
type Settled = (Readonly<{ kind: 'done' }> & Aside) | Readonly<{ kind: 'unsure' }> | NotSettled
type NotSettled = Readonly<{ kind: 'stopped'; text: string; canGoLocal: boolean }> & Aside
type Sent = Doing & Pick<Press, 'wanted' | 'aside'>
const stopped = (
  text: string,
  { canGoLocal = false, aside = [] }: Partial<Omit<NotSettled, 'kind' | 'text'>> = {},
): NotSettled => ({ kind: 'stopped', text, canGoLocal, aside })
const UNSURE = { kind: 'unsure' } as const

/** What the directories of the instances looked at here follow, and what a person asked for: a press goes on, and what
 * became of it is known, wherever they go meanwhile. */
export class DirectoryConventions {
  readonly told = new Listeners()
  readonly turnedDown: TurnedDown
  readonly #given: ConventionsGiven
  readonly #held = new Map<string, Held>()
  readonly #asked = new WeakMap<object, Declaration>()

  constructor(given: ConventionsGiven) {
    this.#given = given
    this.turnedDown = given.turnedDown
  }

  /** From now on it is read what these directories look like, until what is given back is called. */
  look(
    at: WatchedInstance,
  ): Readonly<{ at: (paths: readonly string[]) => void; stop: () => void }> {
    const held = this.#of(at)
    const mine = {}
    held.watchers.set(mine, [])
    void held.read()
    return {
      at: paths => {
        const was = held.watchers.get(mine)
        if (was === undefined || JSON.stringify(was) === JSON.stringify(paths)) return
        held.watchers.set(mine, paths)
        void held.read()
      },
      stop: () => {
        held.watchers.delete(mine)
        this.#letGo(held)
      },
    }
  }

  of(at: WatchedInstance): ConventionsRead {
    return this.#held.get(keyOf(at))?.answer ?? NOTHING
  }

  pressAt(at: WatchedInstance, path: string): Press | null {
    return this.#held.get(keyOf(at))?.presses.get(path) ?? null
  }

  readAgain(at: WatchedInstance): Promise<void> {
    return this.#held.get(keyOf(at))?.read() ?? Promise.resolve()
  }

  async press(at: WatchedInstance, wanted: Wanted, { act, into }: Doing = FOLLOW): Promise<void> {
    const held = this.#of(at)
    const before = held.presses.get(wanted.path)
    if (isGoing(before)) return
    if (act === 'follow')
      this.turnedDown.takeBack({ at, path: wanted.path, convention: wanted.convention })
    const press = { wanted, act, into, aside: before?.aside ?? [] }
    this.#set(held, { ...press, kind: 'under-way' })
    await this.#settle(held, press, await this.#declare(held, press))
  }

  async askAgain(at: WatchedInstance, path: string): Promise<void> {
    const held = this.#held.get(keyOf(at))
    const press = held?.presses.get(path)
    const asked = this.#asked.get(press?.wanted ?? this)
    if (held === undefined || press?.kind !== 'unsure' || press.isAsking || asked === undefined)
      return
    this.#set(held, { ...press, isAsking: true })
    await this.#settle(held, press, await this.#fateOf(asked, press))
  }

  putAway(at: WatchedInstance, path: string): void {
    const held = this.#held.get(keyOf(at))
    if (held === undefined || isGoing(held.presses.get(path))) return
    held.presses.delete(path)
    this.#letGo(held)
    this.told.tell()
  }

  #of(at: WatchedInstance): Held {
    const key = keyOf(at)
    const known = this.#held.get(key)
    if (known !== undefined) return known
    const held: Held = {
      at,
      watchers: new Map(),
      presses: new Map(),
      read: oneAtATime(() => this.#read(held)),
      answer: NOTHING,
    }
    this.#held.set(key, held)
    return held
  }

  #letGo(held: Held): void {
    if (held.watchers.size === 0 && held.presses.size === 0) this.#held.delete(keyOf(held.at))
  }

  async #read(held: Held): Promise<void> {
    const { client, isServed } = this.#given
    if (!isServed()) return
    const wanted = [...new Set([...held.watchers.values()].flat())]
    const proposed: Proposal[] = []
    for (let from = 0; ; from += LOOKED_AT_ONCE) {
      const lookedAt = wanted.slice(from, from + LOOKED_AT_ONCE)
      const answer = await client['read-conventions']({ ...held.at, lookedAt }).catch(() => null)
      // What cannot be read now is as it was: the tree says that what is shown may be old.
      if (answer?.outcome !== 'succeeded') return
      proposed.push(...answer.body.proposed)
      if (from + LOOKED_AT_ONCE < wanted.length) continue
      held.answer = readOf(answer.body, proposed)
      break
    }
    this.told.tell()
  }

  #set(held: Held, press: Press): void {
    held.presses.set(press.wanted.path, press)
    this.told.tell()
  }

  async #settle(held: Held, press: Sent, end: Settled): Promise<void> {
    let now = end
    const asked = this.#asked.get(press.wanted)
    if (now.kind === 'unsure' && asked !== undefined) {
      this.#set(held, { ...press, kind: 'unsure', isAsking: true })
      for (const wait of ASK_AFTER_MS) {
        await new Promise<void>(resolve => void this.#given.after(wait, resolve))
        now = await this.#fateOf(asked, press)
        if (now.kind !== 'unsure') break
      }
    }
    if (now.kind === 'unsure') return this.#set(held, { ...press, kind: 'unsure', isAsking: false })
    const aside = [...press.aside, ...now.aside]
    if (now.kind === 'stopped') this.#set(held, { ...press, ...now, aside })
    const before = held.answer
    await held.read()
    if (now.kind === 'done') this.#done(held, { ...press, aside }, held.answer !== before)
  }

  #done(held: Held, press: Sent, isReadSince: boolean): void {
    const { act, aside, wanted } = press
    const { path, convention, title } = wanted
    const { directories, proposed } = held.answer
    const here = isReadSince ? directories.get(path) : undefined
    if (act !== 'follow' && here?.convention === convention) {
      const text = stillFollowsWords(title, here.writtenIn)
      const canGoLocal = here.writtenIn === 'shared'
      return this.#set(held, { ...press, kind: 'stopped', text, canGoLocal })
    }
    const looksLikeIt = proposed.get(path)?.some(each => each.convention === convention) === true
    if (act !== 'follow' && (looksLikeIt || !isReadSince))
      this.turnedDown.add({ at: held.at, path, convention })
    if (aside.length > 0) return this.#set(held, { ...press, kind: 'done' })
    held.presses.delete(path)
    this.#letGo(held)
    this.told.tell()
  }

  async #declare({ at }: Held, { wanted, act, into }: Sent): Promise<Settled> {
    const { client, names } = this.#given
    const { path, convention, from } = wanted
    for (let tries = 0; tries < TRIES; tries += 1) {
      const operation = writeNameOf(names.next())
      const install = act === 'follow' ? from : null
      const body: Declaration = { ...at, path, operation, act, convention, into, install }
      this.#asked.set(wanted, body)
      const answer = await client['declare-convention'](body).catch(() => null)
      if (answer?.outcome !== 'not-committed') return settledOf(answer, wanted, { act, into })
      const why = answer.body
      if (why.why === 'ahead') names.ahead(why.nowMs)
      else if (why.why === 'forgotten') names.forgot(why.afterMs)
      else return settledOf(answer, wanted, { act, into })
    }
    return stopped(`${NOT_DONE[act]}：服务这时接不下，稍后再试。`)
  }

  async #fateOf(asked: Declaration, { wanted, act }: Sent): Promise<Settled> {
    const { client } = this.#given
    const answer = await client['query-declare-convention'](asked).catch(() => null)
    if (answer?.outcome !== 'succeeded') return UNSURE
    if (answer.body.kind === 'unknown') return UNSURE
    const { aside } = answer.body
    if (answer.body.kind === 'declared') return { kind: 'done', aside }
    const isInstalled = answer.body.isInstalled === true && wanted.from !== null
    return stopped(
      isInstalled
        ? `「${wanted.from?.plugin ?? ''}」装上了，还没有记下。再点一次。`
        : `${NOT_DONE[act]}，再点一次。`,
      { aside },
    )
  }
}

const isGoing = (press: Press | undefined): boolean =>
  press?.kind === 'under-way' || press?.kind === 'unsure'

function settledOf(answer: Declared | null, { from }: Wanted, doing: Doing): Settled {
  const left = NOT_DONE[doing.act]
  switch (answer?.outcome) {
    case 'succeeded':
      return { kind: 'done', aside: answer.body.aside }
    case 'not-committed': {
      const { body } = answer
      if (body.why === 'not-installed') return stopped(notInstalledWords(body, from))
      if (body.why !== 'not-declared') return UNSURE
      const { because, isInstalled, aside } = body
      return stopped(notDeclaredWords(because, isInstalled ? from : null, doing), {
        canGoLocal: canGoLocal(because, doing),
        aside,
      })
    }
    case 'denied':
    case 'protocol-rejected':
    case 'unavailable':
    case 'basis-unavailable':
      return stopped(`${left}：${readRefusal(answer.outcome)}。`)
    case 'not-found':
      return stopped(
        `${left}：${answer.body.what === 'path' ? '这个目录不在了' : unusable(answer.body.reason)}。`,
      )
    case 'invalid':
      return stopped(`${left}：服务没有收下。`)
    default:
      return UNSURE
  }
}
