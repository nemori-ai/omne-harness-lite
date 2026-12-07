import { tenantCodec } from '@omne-harness/legal-identity'
import type { Custody } from '@omne-harness/media-contract'
import type { MediaMemberPorts } from '@omne-harness/media-drb'
import { readReferenceText } from '@omne-harness/media-protocol'

/** Media as the DRB kind `media.object` asks it: the object a reference text names in the asker's tenant, at each question. */
export function mediaMemberPorts(
  custodyOf: () => Pick<Custody, 'describe'> | undefined,
): MediaMemberPorts {
  return {
    async look(asker, reference) {
      const custody = custodyOf()
      if (custody === undefined) return { kind: 'unavailable', reason: 'media is not there' }
      const ref = readReferenceText(reference)
      const tenant = tenantCodec.parse(asker.tenant)
      if (ref === null || !tenant.ok) return { kind: 'not-found' }
      const read = await custody.describe({ tenant: tenant.value, ref })
      if ('ok' in read) {
        const { facts, name } = read.ok
        const found = { kind: 'found', mediaType: ref.mediaType, facts } as const
        return name === undefined ? found : { ...found, name }
      }
      return read.failure.kind === 'invalid-reference'
        ? { kind: 'not-found' }
        : { kind: 'unavailable', reason: 'media cannot be read now' }
    },
  }
}
