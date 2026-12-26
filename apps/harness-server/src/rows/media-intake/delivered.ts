import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { ContentReference } from '@omne-harness/content-block'
import { writeJsonText } from '@omne-harness/json-text'
import type { DeliveredFile, DeliveredPorts } from '@omne-harness/media-adapters'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { readReferenceText, referenceText } from '@omne-harness/media-protocol'
import { readDeliveredFiles, type Delivered } from '@omne-harness/session-access'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'

const PAGE_BYTES = 1024 * 1024

function fileOf({ content, atMs }: Delivered): DeliveredFile {
  const { name, ref } = JSON.parse(writeJsonText(content)) as {
    name: string
    ref: ContentReference
  }
  return { name, ref, atMs }
}

/** What a session delivered is what its log says it did, read as whoever may list its delivered files reads it. */
export function deliveredPorts(ctx: Context): DeliveredPorts<unknown> {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  return {
    async delivered({ principal, tenant, session, signal }) {
      const service = reader.get(sessionKey, false) as SessionService<Principal> | undefined
      if (service === undefined) return null
      const access = { principal: principal as Principal, tenant, session }
      const read = await readDeliveredFiles(service.history, access, PAGE_BYTES, signal)
      return typeof read === 'object' && 'ok' in read ? read.ok.files.map(fileOf) : null
    },
    custody: () => ctx.get(mediaKey, false)?.custody,
    textOf: referenceText,
    refOf: readReferenceText,
  }
}
