/** What the assembly lends to tell that the run a card came from has ended, as the client already holds it, by the tenant's text. */
export type RunsEnded = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  ended: (tenant: string, session: string, run: string) => boolean
}>
