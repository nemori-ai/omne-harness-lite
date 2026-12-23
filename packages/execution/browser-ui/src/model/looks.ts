import type { BrowserTabView } from '@omne-harness/browser-protocol'

/** What a session shows: the tab the person picked, or null to go where the agent goes. */
export class Looks {
  readonly #picked = new Map<string, string | null>()
  readonly #listeners = new Set<() => void>()

  of = (session: string): string | null => this.#picked.get(session) ?? null
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }
  pick(session: string, tab: string | null): void {
    if (this.of(session) === tab) return
    this.#picked.set(session, tab)
    for (const listener of this.#listeners) listener()
  }
}

const waits = ({ hold }: BrowserTabView): boolean => hold.holder === 'person' && hold.why === 'card'

const works = ({ busy, hold }: BrowserTabView): boolean => busy && hold.holder === 'agent'

/** The tab whose place it is to be seen now: one that waits for the person, else one the agent is at work in. Of several
 *  the one shown before stays. */
export function calling(
  tabs: readonly BrowserTabView[],
  before: string | null,
): BrowserTabView | undefined {
  const shown = tabs.filter(({ tab }) => tab === before)
  return shown.find(waits) ?? tabs.find(waits) ?? shown.find(works) ?? tabs.findLast(works)
}

/** The tab to show: the picked one while it is open, else the one that calls, else the one shown before, else the last. */
export function shownOf(
  tabs: readonly BrowserTabView[],
  picked: string | null,
  before: string | null,
): BrowserTabView | undefined {
  const named = (tab: string | null) => tabs.find(each => each.tab === tab)
  return named(picked) ?? calling(tabs, before) ?? named(before) ?? tabs.at(-1)
}

/** A tab a page opened under the person's hands: they meant to go there. */
export function openedByPerson(
  tabs: readonly BrowserTabView[],
  before: readonly BrowserTabView[],
): BrowserTabView | undefined {
  const known = new Set(before.map(({ tab }) => tab))
  return tabs.findLast(
    ({ tab, hold }) => !known.has(tab) && hold.holder === 'person' && hold.why === 'person',
  )
}
