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
  notDeclaredWords,
  notInstalledWords,
  type DeclaredWhere,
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

/** What a person asks for by a press. `from`: the plugin that has to be installed first. */
export type Wanted = Readonly<Pick<Proposal, 'path' | 'convention' | 'title' | 'from'>>

/** Where a press got to. `stopped`: it is known not to have been written, and `text` says why. */
export type Press = Readonly<{ wanted: Wanted; into: DeclaredWhere }> &
  Readonly<
    | { kind: 'under-way' }
    | { kind: 'unsure'; isAsking: boolean }
    | { kind: 'stopped'; text: string; canGoLocal: boolean }
  >

export type ConventionsRead = Readonly<{
  /** False until it was read a first time. */
  isRead: boolean
  /** By the path of the directory. */
  directories: ReadonlyMap<string, ConventionHere>
  proposed: ReadonlyMap<string, readonly Proposal[]>
  /** The file that cannot be read, and why; null when both were. */
  unreadable: Readonly<{ file: string; reason: string }> | null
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
}
const ASK_AFTER_MS = [500, 2_000, 6_000]
const TRIES = 3

const keyOf = ({ tenant, workspace, instance }: WatchedInstance): string =>
  JSON.stringify([tenant, workspace, instance])

function readOf({ declared, proposed }: WorkspaceConventionsBody): ConventionsRead {
  const byPath = new Map<string, readonly Proposal[]>()
  for (const each of proposed) byPath.set(each.path, [...(byPath.get(each.path) ?? []), each])
  return declared.kind === 'unreadable'
    ? { ...NOTHING, isRead: true, unreadable: { file: declared.file, reason: declared.reason } }
    : {
        isRead: true,
        directories: new Map(declared.directories.map(each => [each.path, each])),
        proposed: byPath,
        unreadable: null,
      }
}

export type ConventionsGiven = Readonly<{
  client: Client
  names: SaveNames
  turnedDown: TurnedDown
  /** Whether the service the connection is to now can tell of conventions: an older one cannot. */
  isServed: () => boolean
  after: (ms: number, run: () => void) => () => void
}>

type Settled = Readonly<{ kind: 'declared' }> | Readonly<{ kind: 'unsure' }> | NotSettled
type NotSettled = Readonly<{ kind: 'stopped'; text: string; canGoLocal: boolean }>
const stopped = (text: string, canGoLocal = false): NotSettled => ({
  kind: 'stopped',
  text,
  canGoLocal,
})
const DECLARED = { kind: 'declared' } as const
const UNSURE = { kind: 'unsure' } as const

/** What the directories of the instances looked at here follow, and what a person asked for: a press goes on, and what
 * became of it is known, wherever they go meanwhile. */
export class DirectoryConventions {
  readonly told = new Listeners()
  readonly turnedDown: TurnedDown
  readonly #given: ConventionsGiven
  readonly #held = new Map<string, Held>()
  /** The body a press was sent with last: by it the service knows it again. */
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

  async press(at: WatchedInstance, wanted: Wanted, into: DeclaredWhere = 'shared'): Promise<void> {
    const held = this.#of(at)
    if (isGoing(held.presses.get(wanted.path))) return
    this.turnedDown.takeBack({ at, path: wanted.path, convention: wanted.convention })
    const press = { wanted, into }
    this.#set(held, { ...press, kind: 'under-way' })
    await this.#settle(held, press, await this.#declare(held, press))
  }

  /** What became of a press is asked again; the answer may be that it was never made. */
  async askAgain(at: WatchedInstance, path: string): Promise<void> {
    const held = this.#held.get(keyOf(at))
    const press = held?.presses.get(path)
    const asked = this.#asked.get(press?.wanted ?? this)
    if (held === undefined || press?.kind !== 'unsure' || press.isAsking || asked === undefined)
      return
    this.#set(held, { ...press, isAsking: true })
    await this.#settle(held, press, await this.#fateOf(asked, press.wanted))
  }

  /** The person has seen why it stopped. */
  putAway(at: WatchedInstance, path: string): void {
    const held = this.#held.get(keyOf(at))
    if (held?.presses.get(path)?.kind !== 'stopped') return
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
    const lookedAt = [...new Set([...held.watchers.values()].flat())]
    const answer = await client['read-conventions']({ ...held.at, lookedAt }).catch(() => null)
    // What cannot be read now is as it was: the tree says that what is shown may be old.
    if (answer?.outcome !== 'succeeded') return
    held.answer = readOf(answer.body)
    this.told.tell()
  }

  #set(held: Held, press: Press): void {
    held.presses.set(press.wanted.path, press)
    this.told.tell()
  }

  async #settle(held: Held, press: Pick<Press, 'wanted' | 'into'>, end: Settled): Promise<void> {
    let now = end
    const asked = this.#asked.get(press.wanted)
    if (now.kind === 'unsure' && asked !== undefined) {
      this.#set(held, { ...press, kind: 'unsure', isAsking: true })
      for (const wait of ASK_AFTER_MS) {
        await new Promise<void>(resolve => void this.#given.after(wait, resolve))
        now = await this.#fateOf(asked, press.wanted)
        if (now.kind !== 'unsure') break
      }
    }
    if (now.kind === 'unsure') return this.#set(held, { ...press, kind: 'unsure', isAsking: false })
    if (now.kind === 'stopped') this.#set(held, { ...press, ...now })
    await held.read()
    if (now.kind !== 'declared') return
    held.presses.delete(press.wanted.path)
    this.#letGo(held)
    this.told.tell()
  }

  async #declare({ at }: Held, { wanted, into }: Pick<Press, 'wanted' | 'into'>): Promise<Settled> {
    const { client, names } = this.#given
    const { path, convention, from } = wanted
    for (let tries = 0; tries < TRIES; tries += 1) {
      const operation = writeNameOf(names.next())
      const body: Declaration = { ...at, path, operation, convention, into, install: from }
      this.#asked.set(wanted, body)
      const answer = await client['declare-convention'](body).catch(() => null)
      if (answer?.outcome !== 'not-committed') return settledOf(answer, wanted)
      const why = answer.body
      if (why.why === 'ahead') names.ahead(why.nowMs)
      else if (why.why === 'forgotten') names.forgot(why.afterMs)
      else return settledOf(answer, wanted)
    }
    return stopped('没有记下：服务这时接不下，稍后再试。')
  }

  async #fateOf(asked: Declaration, wanted: Wanted): Promise<Settled> {
    const { client } = this.#given
    const answer = await client['query-declare-convention'](asked).catch(() => null)
    if (answer?.outcome !== 'succeeded') return UNSURE
    if (answer.body.kind !== 'not-declared')
      return answer.body.kind === 'declared' ? DECLARED : UNSURE
    const isInstalled = answer.body.isInstalled === true && wanted.from !== null
    return stopped(
      isInstalled
        ? `「${wanted.from?.plugin ?? ''}」装上了，还没有记下。再点一次。`
        : '没有记下，再点一次。',
    )
  }
}

const isGoing = (press: Press | undefined): boolean =>
  press?.kind === 'under-way' || press?.kind === 'unsure'

function settledOf(answer: Declared | null, { from }: Wanted): Settled {
  switch (answer?.outcome) {
    case 'succeeded':
      return DECLARED
    case 'not-committed': {
      const { body } = answer
      if (body.why === 'not-installed') return stopped(notInstalledWords(body, from))
      if (body.why !== 'not-declared') return UNSURE
      const { because, isInstalled } = body
      return stopped(notDeclaredWords(because, isInstalled ? from : null), canGoLocal(because))
    }
    case 'denied':
    case 'protocol-rejected':
    case 'unavailable':
    case 'basis-unavailable':
      return stopped(`没有记下：${readRefusal(answer.outcome)}。`)
    case 'not-found':
      return stopped(
        `没有记下：${answer.body.what === 'path' ? '这个目录不在了' : unusable(answer.body.reason)}。`,
      )
    case 'invalid':
      return stopped('没有记下：服务没有收下。')
    default:
      return UNSURE
  }
}
