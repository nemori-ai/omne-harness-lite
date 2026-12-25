/** The modules built into the file this thread runs, by the key of what each was built from. */
export type PrebuiltModules = ReadonlyMap<string, () => Promise<unknown>>

let kept: PrebuiltModules = new Map()

export function keepPrebuilt(modules: PrebuiltModules): void {
  kept = modules
}

/** The digest of a module's file, and what the module is told in its address. */
export const prebuiltKey = (digest: string, address: URL): string => `${digest}${address.search}`

export function prebuiltModule(key: string): (() => Promise<unknown>) | undefined {
  return kept.get(key)
}
