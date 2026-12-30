import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { OneAtATime } from './one-at-a-time.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'search-history' | 'reword-search'>
type Body = Parameters<Client['search-history']>[0]
type Answer = Awaited<ReturnType<Client['search-history']>>
type Page = Extract<Answer, { outcome: 'succeeded' }>['body']
export type SearchHit = Page['hits'][number]
export type SearchIncomplete = NonNullable<Page['incomplete']>

export type SearchAsk = Readonly<{
  text: string
  mode: 'closest' | 'words' | 'regex'
  caseSensitive: boolean
  onlyMine: boolean
  workspace: string | null
}>

export type Reworded = readonly string[] | 'asked' | 'failed' | null

/** Whether a model read the first hits to put them in order; null where that is off. */
export type Reread = 'asked' | 'done' | 'failed' | null

export type SearchView =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'searching'; ask: SearchAsk; hits: readonly SearchHit[] }>
  | Readonly<{
      kind: 'listed'
      ask: SearchAsk
      hits: readonly SearchHit[]
      next: string | null
      incomplete: SearchIncomplete | null
      nowhere: readonly string[]
      unplaced: number
      meaning: 'preparing' | 'failed' | null
      reworded: Reworded
      reread: Reread
    }>
  | Readonly<{ kind: 'refused'; ask: SearchAsk; hits: readonly SearchHit[]; text: string }>

export function contentOf(ask: SearchAsk): Body['content'] | null {
  const { caseSensitive, mode } = ask
  if (mode === 'regex')
    return ask.text === '' ? null : { kind: 'regex', pattern: ask.text, caseSensitive }
  if (mode === 'closest') {
    const text = ask.text.trim()
    return text === '' ? null : { kind: 'literals', all: [text], caseSensitive: false }
  }
  const all = ask.text.split(/\s+/u).filter(word => word !== '')
  return all.length === 0 ? null : { kind: 'literals', all, caseSensitive }
}

const REASON: Readonly<Record<SearchIncomplete['reason'], string>> = {
  budget: '这次搜索到了上限',
  'tail-budget': '最新的一段还没读完',
  rebuilding: '索引正在建',
}

/** Why a page is not through, in words: an unfinished search is never shown as "nothing found". */
export function incompleteText(incomplete: SearchIncomplete): string {
  const parts = [REASON[incomplete.reason]]
  if (incomplete.behind > 0) parts.push(`还有 ${incomplete.behind} 个会话没读完`)
  return `还没搜完：${parts.join('，')}。`
}

export function sameAsk(left: SearchAsk, right: SearchAsk): boolean {
  const asked = (ask: SearchAsk) =>
    JSON.stringify([ask.mode, contentOf(ask), ask.onlyMine, ask.workspace])
  return asked(left) === asked(right)
}

export const CLOSEST = 50
export const REWORD_REST_MS = 700
const MOST_KEPT = 50

export const nowhereText = (words: readonly string[]): string =>
  `没有一条提到${words.map(word => `「${word}」`).join('')}。`

export const REWORDING = '正在换几种说法再找……'
export const REWORDING_FAILED = '这次没能换别的说法找，只按原话找了。'
export const rewordedText = (words: readonly string[]): string =>
  `也用别的说法找了（${String(words.length)} 个）`

export const REREAD_TEXT = {
  asked: '正在把前面几条读一遍，重新排……',
  done: '前面几条已请小模型读过，按像不像重新排了。',
  failed: '这次没能读一遍重新排，次序照旧。',
} as const
export const MEANING_TEXT = {
  preparing: '「按意思找」还在准备，这次可能没找全。刚打开时要先下载模型，网慢时要几分钟。',
  failed: '「按意思找」现在用不了，这次只按写下的字找。',
} as const
export const unplacedText = (sessions: number): string =>
  `有 ${String(sessions)} 段会话认不出在哪个工作区，没有搜。`

export function indexText(incomplete: SearchIncomplete): string | null {
  const { progress } = incomplete
  return progress === null ? null : `索引建到 ${progress.indexed}/${progress.total}`
}

const QUERY_REASON: Readonly<Record<string, string>> = {
  'pattern-invalid': '这条正则写得不对。',
  'pattern-too-long': '这条正则太长了。',
  'pattern-too-large': '这条正则太复杂了。',
  'literal-too-long': '要找的词太长了。',
  'too-many-literals': '要找的词太多了，至多 8 个。',
}

export function refusalText(answer: Exclude<Answer, { outcome: 'succeeded' }> | Unsent): string {
  switch (answer.outcome) {
    case 'invalid':
      if (answer.body.field === 'cursor') return '索引换了一份，请重新搜一次。'
      return QUERY_REASON[answer.body.reason] ?? `这次搜索没有被接受：${answer.body.reason}`
    case 'limited':
      return '同时在跑的搜索太多了，稍后再试。'
    case 'denied':
      return '没有权限，或登录已失效。'
    default:
      return '历史暂时搜不了。'
  }
}

type Unsent = Readonly<{ outcome: 'unavailable' }>
const IDLE: SearchView = { kind: 'idle' }
type Told = Readonly<{ words: readonly string[]; said: readonly string[] }>
type Entry = {
  view: SearchView
  listeners: Set<() => void>
  asked: number
  line: OneAtATime
  told: Map<string, Told>
}
type Asking = Readonly<{
  tenant: string
  turn: number
  ask: SearchAsk
  cursor: string | null
  hits: readonly SearchHit[]
}>

// Session is the authority: the store holds what it answered last, for the ask it was given.
export class HistorySearchStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string): SearchView {
    return this.entries.get(tenant)?.view ?? IDLE
  }

  subscribe(tenant: string, listener: () => void): () => void {
    const entry = this.entryOf(tenant)
    entry.listeners.add(listener)
    return () => entry.listeners.delete(listener)
  }

  search(tenant: string, ask: SearchAsk): Promise<void> {
    return this.ask(tenant, ask, null, [])
  }

  more(tenant: string): Promise<void> {
    const shown = this.read(tenant)
    if (shown.kind !== 'listed' || shown.next === null) return Promise.resolve()
    return this.ask(tenant, shown.ask, shown.next, shown.hits)
  }

  private entryOf(tenant: string): Entry {
    const entry = this.entries.get(tenant) ?? {
      view: IDLE,
      listeners: new Set(),
      asked: 0,
      line: new OneAtATime(),
      told: new Map(),
    }
    this.entries.set(tenant, entry)
    return entry
  }

  private async ask(
    tenant: string,
    ask: SearchAsk,
    cursor: string | null,
    hits: readonly SearchHit[],
  ): Promise<void> {
    const entry = this.entryOf(tenant)
    entry.asked += 1
    const turn = entry.asked
    if (contentOf(ask) === null) return this.show(entry, IDLE)
    const shown = cursor === null && entry.view.kind !== 'idle' ? entry.view.hits : hits
    this.show(entry, { kind: 'searching', ask, hits: shown })
    const known = ask.mode === 'closest' ? entry.told.get(ask.text.trim()) : null
    const asking = { tenant, turn, ask, cursor, hits }
    let offered = await this.page(asking, known ?? null)
    if (known === undefined) offered = (await this.reword(asking)) ?? offered
    if (offered && turn === entry.asked) await this.reread(asking)
  }

  private show(entry: Entry, view: SearchView): void {
    entry.view = view
    for (const listener of entry.listeners) listener()
  }

  private async page(
    { tenant, turn, ask, cursor, hits }: Asking,
    told: Told | null,
    reread = false,
  ): Promise<boolean> {
    const entry = this.entryOf(tenant)
    const owner = readTenantText(tenant)
    const body = {
      tenant: owner,
      content: contentOf(ask),
      cursor,
      modelReadable: 'only',
      ...(ask.mode === 'closest' ? { closest: true, limit: CLOSEST } : {}),
      ...(told === null || told.words.length === 0 ? {} : { elsewhere: [told.words.join(' ')] }),
      ...(told === null || told.said.length === 0 ? {} : { said: told.said }),
      ...(reread ? { reread } : {}),
      ...(ask.onlyMine ? { kinds: ['message.user'] } : {}),
      ...(ask.workspace === null ? {} : { workspace: ask.workspace }),
    }
    let offered = false
    await entry.line.run(async () => {
      if (turn !== entry.asked) return
      const answer: Answer | Unsent =
        owner === undefined
          ? { outcome: 'unavailable' }
          : await notSent(() => this.client['search-history'](body as Body))
      // A newer ask was made meanwhile, an empty box too: its answer is the one to show.
      if (turn !== entry.asked) return
      if (reread && answer.outcome !== 'succeeded' && entry.view.kind === 'listed')
        return this.show(entry, { ...entry.view, reread: 'failed' })
      if (answer.outcome !== 'succeeded')
        return this.show(entry, { kind: 'refused', ask, hits, text: refusalText(answer) })
      const { next, incomplete, nowhere = [], unplaced = 0, meaning = null } = answer.body
      const all = [...hits, ...answer.body.hits]
      const listed = { ask, hits: all, next, incomplete, nowhere, unplaced, meaning }
      offered = answer.body.reread === 'offered'
      const read = answer.body.reread
      this.show(entry, {
        kind: 'listed',
        ...listed,
        reworded: told?.words ?? null,
        reread: read === undefined || read === 'offered' ? null : read,
      })
    })
    return offered
  }

  /** What was typed is found first; then the same once more with words a model gives for it. */
  private async reword({ tenant, turn, ask }: Asking): Promise<boolean | undefined> {
    const entry = this.entryOf(tenant)
    const say = (reworded: Reworded) => {
      if (turn === entry.asked && entry.view.kind === 'listed')
        this.show(entry, { ...entry.view, reworded })
    }
    if (entry.view.kind !== 'listed') return undefined
    say('asked')
    await new Promise(rested => setTimeout(rested, REWORD_REST_MS))
    if (turn !== entry.asked) return undefined
    const text = ask.text.trim()
    const owner = readTenantText(tenant)!
    const answer = await notSent(() => this.client['reword-search']({ tenant: owner, text }))
    if (answer.outcome !== 'succeeded') {
      say('failed')
      return undefined
    }
    const { words, said = [] } = answer.body
    if (entry.told.size >= MOST_KEPT) entry.told.clear()
    entry.told.set(text, { words, said })
    if (words.length + said.length === 0) {
      say(null)
      return undefined
    }
    if (turn !== entry.asked) return undefined
    return this.page({ tenant, turn, ask, cursor: null, hits: [] }, { words, said })
  }

  /** What was found stands while a model reads it; then it is shown in the order of that. */
  private async reread(asking: Asking): Promise<void> {
    const entry = this.entryOf(asking.tenant)
    const { view } = entry
    if (view.kind !== 'listed') return
    this.show(entry, { ...view, reread: 'asked' })
    await this.page(asking, entry.told.get(asking.ask.text.trim()) ?? null, true)
  }
}

export type HitGroup = Readonly<{ session: string; hits: readonly SearchHit[] }>

/** The hits by the session they are of, in the order the first hit of each came: reading on adds to
 * a group and never moves one. */
export function groupsOf(hits: readonly SearchHit[]): readonly HitGroup[] {
  return Array.from(
    Map.groupBy(hits, hit => hit.session),
    ([session, own]) => ({
      session,
      hits: own,
    }),
  )
}
