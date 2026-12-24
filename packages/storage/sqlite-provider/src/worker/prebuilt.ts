/** The modules built into the file this thread runs, by the digest of the file each was built from. */
export type PrebuiltModules = ReadonlyMap<string, () => Promise<unknown>>

let kept: PrebuiltModules = new Map()

export function keepPrebuilt(modules: PrebuiltModules): void {
  kept = modules
}

export function prebuiltModule(digest: string): (() => Promise<unknown>) | undefined {
  return kept.get(digest)
}
