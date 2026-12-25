import type {
  FileSource,
  SourceFacts,
  SourceNews,
  SourceRead,
} from '@omne-harness/file-view-contract'
import type { TenantId } from '@omne-harness/public-contract'
import { videoTypeOf } from './document-types.ts'
import { saveName } from './save-name.ts'
import { readSpan, WHOLE, type MediaClient, type Reference } from './upload.ts'

/** Whose hands a file came into the conversation by, and what that makes of it for whoever looks at it. */
const DELIVERED = {
  origin: '这次对话交付的',
  scriptsOpen: 'running',
  access: { kind: 'read-only', reason: '这是交付时的那一版' },
} as const satisfies Partial<SourceFacts>
const ATTACHED = {
  origin: '附件',
  scriptsOpen: 'reading',
  access: { kind: 'read-only', reason: '附件是一份不变的拷贝' },
} as const satisfies Partial<SourceFacts>

export type MediaFile = Readonly<{
  client: MediaClient
  tenant: TenantId
  ref: Reference
  /** The name the block carries; without one the name it was uploaded with is asked for once someone looks. */
  name: string | undefined
  delivered: boolean
}> &
  Required<Pick<FileSource, 'openBeside'>>

/** A version kept by the media domain, to be seen: it never changes, and it cannot be kept from here. */
export function mediaFileSource(file: MediaFile): FileSource {
  const { client, tenant, ref, openBeside } = file
  const listeners = new Set<(news: SourceNews) => void>()
  const factsFor = (name: string | undefined): SourceFacts => ({
    name: saveName(name, ref.mediaType),
    mediaType: videoTypeOf(ref.mediaType, name) ?? ref.mediaType,
    bytes: Number(ref.bytes),
    version: ref.digest,
    ...(file.delivered ? DELIVERED : ATTACHED),
  })
  let facts = factsFor(file.name)
  let named = file.name !== undefined
  const learnName = async (): Promise<void> => {
    if (named) return
    named = true
    const answer = await client['describe-media']({ tenant, ref }).catch(() => null)
    if (answer?.outcome !== 'succeeded' || answer.body.name === undefined) return
    facts = factsFor(answer.body.name)
    for (const listener of listeners) listener({ kind: 'changed' })
  }
  return {
    identity: JSON.stringify([tenant, ref.storage, ref.key, ref.digest]),
    facts: () => facts,
    read: async (range = WHOLE): Promise<SourceRead> => {
      const answer = await readSpan({ client, tenant, ref, target: null }, range)
      if (answer.kind !== 'read') return answer
      const due = Math.min(range.to, facts.bytes) - range.from
      return answer.mediaType === ref.mediaType && answer.bytes.byteLength === due
        ? { kind: 'read', bytes: answer.bytes }
        : { kind: 'unreadable', reason: '读取的文件与所选版本不符。' }
    },
    watch: listener => {
      listeners.add(listener)
      void learnName()
      return () => void listeners.delete(listener)
    },
    openBeside,
  }
}
