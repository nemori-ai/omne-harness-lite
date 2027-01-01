/** What the assembly lends this page of the accounts the person bound: the shape is the reader's, and nobody else is known here. */
export type Bindings = Readonly<{
  getState(): Readonly<{
    read: 'loading' | 'read' | 'unavailable'
    accounts: readonly Readonly<{ platform: string; account: string }>[]
    code: Readonly<{ platform: string; code: string; until: string }> | null
    failed: string | null
  }>
  subscribe(listener: () => void): () => void
  asks(platform: string): Promise<void>
  takesOff(platform: string): Promise<void>
}>
