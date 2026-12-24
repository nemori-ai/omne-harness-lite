/** Who has a tab, and the lock only the person puts on and takes off. `operating`: the person pressed take over. */
export type TabHold =
  | { readonly holder: 'agent'; readonly locked: boolean }
  | ({ readonly holder: 'person'; readonly locked: boolean; readonly operating: boolean } & (
      | { readonly why: 'card'; readonly token: string }
      | { readonly why: 'person'; readonly token: string | null }
    ))

/** Whether every command of the agent on the tab is refused. */
export const barredHold = (hold: TabHold): boolean => hold.holder === 'person' || hold.locked
