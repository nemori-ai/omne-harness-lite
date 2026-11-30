import { dropBootTokens, type BootRoot } from '../surface/boot-tokens.ts'
import type { AppTokens } from './state.ts'

export { dropBootTokens }

export const TOKENS_KEY = 'omne.tokens'

/** The key, beside the tokens, that names the look they come with. */
const TOKENS_LOOK = 'look'

export type TokenStore = Pick<Storage, 'setItem' | 'removeItem'>

type Tokens = Readonly<Record<string, string>>

/** Keeps what the whole application is tinted with, and the look it comes with, for the boot script of the next cold start to read. */
export function storedTokens(store: () => TokenStore): {
  write(tokens: Tokens, look?: string | undefined): void
} {
  return {
    write(tokens, look) {
      try {
        if (Object.keys(tokens).length === 0) store().removeItem(TOKENS_KEY)
        else
          store().setItem(
            TOKENS_KEY,
            JSON.stringify(look === undefined ? tokens : { ...tokens, [TOKENS_LOOK]: look }),
          )
      } catch {}
    },
  }
}

export type BootTokensDeps = Readonly<{
  store: () => TokenStore
  root: BootRoot
  app: Readonly<{ get(): AppTokens; subscribe(listener: (tokens: AppTokens) => void): () => void }>
  login: Readonly<{ state(): string; subscribe(listener: (state: string) => void): () => void }>
  /** Calls the listener each time everything that is to be loaded has an outcome. */
  outcomes: (listener: () => void) => () => void
}>

/** Keeps for the next start what tints the whole application: only once what is loaded could have put it. */
export function keepBootTokens(deps: BootTokensDeps): () => void {
  const stored = storedTokens(deps.store)
  let settled = false
  const forget = (state: string): void => {
    if (state !== 'signed-out') return
    settled = false
    stored.write({})
    dropBootTokens(deps.root)
  }
  const stops = [
    deps.outcomes(() => {
      settled = true
      dropBootTokens(deps.root)
      const { tokens, look } = deps.app.get()
      stored.write(tokens, look)
    }),
    deps.app.subscribe(({ tokens, look }) => {
      if (settled) stored.write(tokens, look)
    }),
    deps.login.subscribe(forget),
  ]
  forget(deps.login.state())
  return () => {
    for (const stop of stops) stop()
  }
}
