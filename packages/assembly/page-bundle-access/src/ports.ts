/** Where the server supplies page bundles from: the directory the release ships, which may be absent, and the directories the operator named, which must be there. Each holds one directory per version. */
export type PageBundleSources = Readonly<{ shipped: string; named: readonly string[] }>

export type PageBundleAccessInput = Readonly<{
  sources: () => PageBundleSources
  /** The public keys of the publisher, read at each call: a version is supplied when one of them verifies its manifest. */
  publisherKeys: () => readonly string[]
  /** Where a version the server does not supply is told, with why. */
  warn: (line: string) => void
}>
