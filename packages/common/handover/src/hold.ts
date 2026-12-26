/** Who has it, and the lock only the person puts on and takes off. `operating`: the person pressed take over. `why`: what
 * brought it to them; `token`: the card that waits for them. */
export type Hold =
  | { readonly holder: 'agent'; readonly locked: boolean }
  | ({ readonly holder: 'person'; readonly locked: boolean; readonly operating: boolean } & (
      | { readonly why: 'card'; readonly token: string }
      | { readonly why: 'person'; readonly token: string | null }
    ))
export type PersonHold = Extract<Hold, { holder: 'person' }>

export const AGENT_HOLD: Hold = Object.freeze({ holder: 'agent', locked: false })

/** Whether all the agent asks of it is refused. */
export const barredHold = (hold: Hold): boolean => hold.holder === 'person' || hold.locked

export const operable = (hold: Hold): boolean =>
  hold.holder === 'person' && hold.operating && !hold.locked
