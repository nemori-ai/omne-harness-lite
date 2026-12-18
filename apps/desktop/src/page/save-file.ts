import type { SaveAnswer, SaveBridge } from '../shared/save-bridge.ts'

/** The answer of one step when it is the one expected; any other answer fails the step with its reason. */
async function expected<K extends SaveAnswer['kind']>(
  answer: Promise<SaveAnswer>,
  kind: K,
): Promise<Extract<SaveAnswer, { kind: K }>> {
  const got = await answer
  if (got.kind === kind) return got as Extract<SaveAnswer, { kind: K }>
  throw new Error(got.kind === 'failed' ? got.reason : `the main process answered ${got.kind}`)
}

/** The writer the media module asks for, in its own words: write, digest, keep, discard. */
type Written = Readonly<{
  write(part: Uint8Array): Promise<void>
  digest(): Promise<string>
  keep(): Promise<void>
  discard(): Promise<void>
}>

/** Retrieved files written by the main process: it asks where, writes each page and gives the digest. */
export function bridgeSaveFile(bridge: SaveBridge) {
  return async ({
    name,
    bytes,
  }: Readonly<{ name: string; mediaType: string; bytes: number }>): Promise<Written | null> => {
    const begun = await bridge.begin({ name, bytes })
    if (begun.kind === 'cancelled') return null
    const { id } = await expected(Promise.resolve(begun), 'begun')
    return {
      write: async part => void (await expected(bridge.write(id, part), 'written')),
      digest: async () => (await expected(bridge.end(id), 'ended')).digest,
      keep: async () => void (await expected(bridge.keep(id), 'done')),
      discard: async () => void (await expected(bridge.discard(id), 'done')),
    }
  }
}
