import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { writeCanonicalTs } from './ts-canonical.ts'
import type { CanonicalValue } from './index.ts'

const EXPECTED_VERSION = 'omne-native-operators/1'
const NATIVE_THRESHOLD_BYTES = 8192

export type NativeCanonicalBinding = Readonly<{
  operatorsVersion(): string
  canonicalizeStrictJsonText(text: string): string
  canonicalDigestStrictJsonText(text: string): string
}>

export type CanonicalJsonOperator = Readonly<{
  readonly kind: 'native' | 'ts'
  canonicalizeValidatedText(rawJson: string): string
  digestValidatedText(rawJson: string): string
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

export function loadNativeCanonicalBinding(
  load: (path: string) => unknown = createRequire(import.meta.url),
  addonPath: string | null = defaultAddonPath(),
): NativeCanonicalBinding | null {
  if (addonPath === null) return null
  try {
    const candidate = load(addonPath) as Partial<NativeCanonicalBinding> | null | undefined
    if (
      candidate === null ||
      candidate === undefined ||
      typeof candidate.operatorsVersion !== 'function' ||
      candidate.operatorsVersion() !== EXPECTED_VERSION ||
      typeof candidate.canonicalizeStrictJsonText !== 'function' ||
      typeof candidate.canonicalDigestStrictJsonText !== 'function'
    )
      return null
    return candidate as NativeCanonicalBinding
  } catch {
    return null
  }
}

export function createCanonicalOperator(
  tsFallback: Readonly<{
    canonicalizeValidatedText(rawJson: string): string
    digestValidatedText(rawJson: string): string
  }>,
  binding: NativeCanonicalBinding | null = loadNativeCanonicalBinding(),
  thresholdBytes: number = NATIVE_THRESHOLD_BYTES,
): CanonicalJsonOperator {
  if (binding === null) {
    return {
      kind: 'ts',
      canonicalizeValidatedText: tsFallback.canonicalizeValidatedText,
      digestValidatedText: tsFallback.digestValidatedText,
    }
  }
  return {
    kind: 'native',
    canonicalizeValidatedText(rawJson: string): string {
      if (rawJson.length < thresholdBytes) return tsFallback.canonicalizeValidatedText(rawJson)
      return binding.canonicalizeStrictJsonText(rawJson)
    },
    digestValidatedText(rawJson: string): string {
      if (rawJson.length < thresholdBytes) return tsFallback.digestValidatedText(rawJson)
      return binding.canonicalDigestStrictJsonText(rawJson)
    },
  }
}

const defaultTextOperator = createCanonicalOperator({
  canonicalizeValidatedText: rawJson => writeCanonicalTs(JSON.parse(rawJson) as CanonicalValue),
  digestValidatedText: rawJson =>
    `sha256:${createHash('sha256')
      .update(writeCanonicalTs(JSON.parse(rawJson) as CanonicalValue), 'utf8')
      .digest('hex')}`,
})

export function canonicalJsonFromStrictText(rawJson: string): string {
  return defaultTextOperator.canonicalizeValidatedText(rawJson)
}

export function canonicalDigestFromStrictText(rawJson: string): string {
  return defaultTextOperator.digestValidatedText(rawJson)
}
