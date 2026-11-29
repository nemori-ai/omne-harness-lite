import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type { PageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import type { PageBundleAccessInput } from './ports.ts'
import { createSupply } from './supply.ts'

const PART_BYTES = 720_000
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })

const notFound = (reason: 'version' | 'file') => ({
  outcome: 'not-found' as const,
  body: { reason },
})

/** The handlers of page-bundles/v1. The entry has checked the login; nothing here is a tenant's. */
export function createPageBundleContribution(
  input: PageBundleAccessInput,
): Omit<AccessContribution<PageBundlesProtocol>, 'protocol'> {
  const supply = createSupply(input)
  const supplied = () => supply.list().catch(() => ({ kind: 'unreadable' as const }))
  return {
    operations: {
      async list() {
        const read = await supplied()
        if (read.kind !== 'read') return UNAVAILABLE
        const versions = read.versions.map(
          ({ version, digest, note, publisher, time, commit }) => ({
            version,
            digest,
            note,
            publisher,
            time,
            commit,
          }),
        )
        return { outcome: 'succeeded', body: { versions } }
      },
      async 'read-file'(_call, { version: name, path, offset, limit }) {
        const read = await supplied()
        if (read.kind !== 'read') return UNAVAILABLE
        const version = read.versions.find(each => each.version === name)
        if (version === undefined) return notFound('version')
        const digest = version.files.get(path)
        if (digest === undefined) return notFound('file')
        if (limit === 0) return { outcome: 'limited', body: {} }
        try {
          const part = await supply.part(version, path, offset, Math.min(limit, PART_BYTES))
          return { outcome: 'succeeded', body: { ...part, digest } }
        } catch {
          return UNAVAILABLE
        }
      },
    },
    observations: {},
  }
}
