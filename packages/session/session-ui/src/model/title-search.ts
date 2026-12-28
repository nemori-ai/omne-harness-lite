import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { SearchAsk } from './history-search.ts'
import { OneAtATime } from './one-at-a-time.ts'
import { notSent } from './session-driver.ts'
import type { ListedSession } from './session-list.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'list-sessions' | 'list-archived-sessions'>
export type Titled = ListedSession & Readonly<{ archived: boolean }>

export type TitledView =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'listed'; text: string; sessions: readonly Titled[] }>
  | Readonly<{ kind: 'unreadable' }>

const NONE: TitledView = { kind: 'none' }
const SHOWN = 5
/** More words than a title is narrowed by. */
const LONGEST = 200

/** The words looked for in titles. Null: a pattern, or a search among the messages of the person alone. */
export function titleWordsOf({ text, mode, onlyMine }: SearchAsk): string | null {
  const words = text.trim().replace(/\s+/gu, ' ')
  const asks = mode !== 'regex' && !onlyMine && words !== '' && [...words].length <= LONGEST
  return asks ? words : null
}

type Entry = { view: TitledView; listeners: Set<() => void>; asked: number; line: OneAtATime }

/** The sessions whose title of now holds the words of a search: the directory is asked, not the history. */
export class TitleSearchStore {
  private readonly entries = new Map<string, Entry>()
  private readonly client: Client

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string): TitledView {
    return this.entries.get(tenant)?.view ?? NONE
  }

  subscribe(tenant: string, listener: () => void): () => void {
    const entry = this.entryOf(tenant)
    entry.listeners.add(listener)
    return () => entry.listeners.delete(listener)
  }

  async search(tenant: string, ask: SearchAsk): Promise<void> {
    const entry = this.entryOf(tenant)
    const show = (view: TitledView) => {
      entry.view = view
      for (const listener of entry.listeners) listener()
    }
    entry.asked += 1
    const turn = entry.asked
    const text = titleWordsOf(ask)
    if (text === null) return show(NONE)
    await entry.line.run(async () => {
      if (turn !== entry.asked) return
      const sessions = await this.titled(tenant, text, ask.workspace)
      if (turn !== entry.asked) return
      show(sessions === null ? { kind: 'unreadable' } : { kind: 'listed', text, sessions })
    })
  }

  private async titled(
    tenant: string,
    titleContains: string,
    workspace: string | null,
  ): Promise<readonly Titled[] | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return null
    const asked = {
      tenant: owner,
      cursor: null,
      limit: SHOWN,
      conversations: true,
      titleContains,
      ...(workspace === null ? {} : { workspace }),
    }
    const [open, archived] = await Promise.all([
      notSent(() => this.client['list-sessions'](asked)),
      notSent(() => this.client['list-archived-sessions'](asked)),
    ])
    if (open.outcome !== 'succeeded' || archived.outcome !== 'succeeded') return null
    return [
      ...open.body.sessions.map(item => ({ ...item, archived: false })),
      ...archived.body.sessions.map(item => ({ ...item, archived: true })),
    ].slice(0, SHOWN)
  }

  private entryOf(tenant: string): Entry {
    const entry = this.entries.get(tenant) ?? {
      view: NONE,
      listeners: new Set(),
      asked: 0,
      line: new OneAtATime(),
    }
    this.entries.set(tenant, entry)
    return entry
  }
}
