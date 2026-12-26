import type { Context } from '@deepseek-ai/cordis'
import type { AskAnswer, UnitPeers } from '@omne-harness/sqlite-provider'

/** The name a worker's session storage lends this under: a row of the same worker asks for it when it needs it. */
export const SESSION_HOLDERS_KEY = 'harness-server.sessionHolders'

/** Who holds a session now, and one question to that process: for what only the process of a session has. */
export type SessionHolders = Readonly<{
  self: string
  holderOf: UnitPeers['holderOf']
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
  answer(topic: string, by: (asking: unknown) => Promise<unknown>): () => void
}>

export const sessionHoldersOf = (peers: UnitPeers): SessionHolders => ({
  self: peers.self,
  holderOf: unit => peers.holderOf(unit),
  ask: (owner, topic, asking) => peers.ask(owner, topic, asking),
  answer: (topic, by) => peers.answer(topic, by),
})

export const sessionHoldersIn = (ctx: Context): SessionHolders | undefined =>
  ctx.get(SESSION_HOLDERS_KEY, false) as SessionHolders | undefined
