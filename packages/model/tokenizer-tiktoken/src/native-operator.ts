import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const EXPECTED_VERSION = 'omne-native-operators/1'

export interface NativeTokenizerOperatorInstance {
  countPiece(piece: string, cancellation?: Uint8Array): number
  countPieces(pieces: string[], cancellation?: Uint8Array): number[]
  countOrdinaryText(text: string, cancellation?: Uint8Array): string
}

export interface NativeTokenizerOperatorConstructor {
  new (
    pattern: string,
    flatBytes: Uint8Array,
    lengths: number[],
    ranks: number[],
  ): NativeTokenizerOperatorInstance
  fromBpeRanks(pattern: string, bpeRanks: string): NativeTokenizerOperatorInstance
}

export type NativeTokenizerBinding = Readonly<{
  operatorsVersion(): string
  NativeTokenizerOperator: NativeTokenizerOperatorConstructor
}>

const TARGET_FILES: Readonly<Partial<Record<string, string>>> = {
  'darwin-arm64': 'omne-native-operators.darwin-arm64.node',
  'linux-x64': 'omne-native-operators.linux-x64-gnu.node',
}

function defaultAddonPath(
  platform: string = process.platform,
  arch: string = process.arch,
): string | null {
  const filename = TARGET_FILES[`${platform}-${arch}`]
  if (filename === undefined) return null
  try {
    return fileURLToPath(new URL(`../../../../rust/prebuilds/${filename}`, import.meta.url))
  } catch {
    return null
  }
}

export function loadNativeTokenizerBinding(
  load: (path: string) => unknown = createRequire(import.meta.url),
  addonPath: string | null = defaultAddonPath(),
): NativeTokenizerBinding | null {
  if (addonPath === null) return null
  try {
    const candidate = load(addonPath) as Partial<NativeTokenizerBinding> | null | undefined
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate.operatorsVersion !== 'function' ||
      candidate.operatorsVersion() !== EXPECTED_VERSION ||
      typeof candidate.NativeTokenizerOperator !== 'function' ||
      typeof candidate.NativeTokenizerOperator.fromBpeRanks !== 'function'
    )
      return null
    return candidate as NativeTokenizerBinding
  } catch {
    return null
  }
}
