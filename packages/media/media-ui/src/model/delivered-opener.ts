import { readReferenceText } from '@omne-harness/media-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ItemPutter } from '@omne-harness/shell-contract'
import type { FileSources, SourcedFile } from '../view/file-sources.tsx'
import type { FileCopy } from './attachment-tray.ts'
import { readSpan, type MediaClient } from './upload.ts'

/** What was pointed at in a message, as whoever opens it is given it. */
export type SaidThing = Readonly<{
  tenant: string
  mention: Readonly<{ identity: string; shown: string }>
}>
export type MentionOpener = Readonly<{
  open: (given: SaidThing) => Promise<'opened' | 'gone' | 'cannot'>
  copy: (given: SaidThing) => Promise<FileCopy | null>
}>
export type MentionOpenSink = Readonly<{
  put: (shell: ItemPutter, key: string, item: MentionOpener) => () => unknown
}>
/** Shows a file beside the session open now; null while none is. */
export type FilePlace = Readonly<{ here: () => ((file: SourcedFile) => 'opened' | 'left') | null }>

export const DELIVERED = 'media.delivered'
const LEADS_NOWHERE = { kind: 'missing', reason: '这个链接没有指到一个文件。' } as const

export const deliveredOpener = (
  client: MediaClient,
  sources: FileSources,
  place: () => FilePlace | undefined,
): MentionOpener => ({
  async open({ tenant: scope, mention: { identity, shown } }) {
    const tenant = readTenantText(scope)
    const ref = readReferenceText(identity)
    if (tenant === undefined || ref === null) return 'cannot'
    const held = await client['describe-media']({ tenant, ref })
    if (held.outcome !== 'succeeded') return held.outcome === 'not-found' ? 'gone' : 'cannot'
    const file = sources.of({
      tenant: scope,
      content: { ref, name: held.body.name ?? shown.replace(/^@/u, '') },
      delivered: true,
      openBeside: async () => LEADS_NOWHERE,
    })
    return file !== null && place()?.here()?.(file) === 'opened' ? 'opened' : 'cannot'
  },
  async copy({ tenant: scope, mention: { identity, shown } }) {
    const tenant = readTenantText(scope)
    const ref = readReferenceText(identity)
    if (tenant === undefined || ref === null) return null
    const held = await client['describe-media']({ tenant, ref })
    if (held.outcome !== 'succeeded') return null
    return {
      name: held.body.name ?? shown.replace(/^@/u, ''),
      bytes: Number(ref.bytes),
      async read(to) {
        const read = await readSpan(
          { client, tenant, ref, target: null },
          { from: 0, to: to ?? Number(ref.bytes) },
        )
        if (read.kind !== 'read') throw new Error(read.kind)
        return read.bytes
      },
    }
  },
})
