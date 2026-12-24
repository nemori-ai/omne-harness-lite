import type { BrowserTabView } from '@omne-harness/browser-protocol'
import type { LookAt } from '@omne-harness/ui-kit'

/** Which tab is to be seen: one that waits for the person comes before one the agent is at work in. */
export const TABS: LookAt<BrowserTabView> = {
  name: ({ tab }) => tab,
  waits: ({ hold }) => hold.holder === 'person' && hold.why === 'card',
  works: ({ busy, hold }) => busy && hold.holder === 'agent',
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
