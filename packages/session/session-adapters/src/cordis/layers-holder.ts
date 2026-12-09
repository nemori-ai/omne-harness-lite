import type { Access } from '@omne-harness/legal-identity'
import {
  readFixedLayers,
  type FixedLayers,
  type LayersRead,
  type SourceRead,
} from '@omne-harness/request-context-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type { SessionRequestContents } from '@omne-harness/session-cordis-contract'

type Asked = Readonly<{ tenant: string; access: Access<unknown>; session: SessionId }>
type Depends = Readonly<{
  contents(): SessionRequestContents<unknown> | undefined
  warn(line: string): void
}>

const HELD = 32
const said = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

/** Keeps and reads the two layers of requests through the contents of the session; what it read stays parsed, a few at a time. */
export function createLayersHolder({ contents, warn }: Depends) {
  const layers = new Map<string, FixedLayers>()
  const unread = new Set<string>()
  return {
    async keep({ access, session }: Asked, text: string): Promise<SourceRead<string>> {
      let kept: SourceRead<string>
      try {
        const store = contents()
        kept =
          store === undefined
            ? {
                kind: 'unavailable',
                diagnostic: 'request-contents-absent: sessionRequestContents is not provided',
              }
            : await store.keep({ access, session, text })
      } catch (cause) {
        kept = { kind: 'unavailable', diagnostic: `keeping the layers threw: ${said(cause)}` }
      }
      if (kept.kind !== 'value')
        warn(
          `the layers of a request were not kept (${kept.kind === 'unavailable' ? kept.diagnostic : kept.kind}): the request after it computes its own`,
        )
      return kept
    },
    async read({ tenant, access, session }: Asked, digest: string): Promise<LayersRead> {
      const key = `${tenant}\u0000${digest}`
      const held = layers.get(key)
      if (held !== undefined) return { kind: 'read', layers: held, digest }
      const unreadable = (diagnostic: string): LayersRead => {
        // Said once for a digest: every request that continues it would say the same.
        if (!unread.has(key))
          warn(
            `the layers an adopted request names are not readable (${diagnostic}): the request that continues it computes its own`,
          )
        unread.add(key)
        return { kind: 'unreadable', diagnostic }
      }
      const store = contents()
      if (store === undefined) return unreadable('sessionRequestContents is not provided')
      let read
      try {
        read = await store.read({ access, session, digest })
      } catch (cause) {
        return unreadable(`the read threw: ${said(cause)}`)
      }
      if (read.kind !== 'value')
        return unreadable(read.kind === 'denied' ? 'the read was denied' : read.diagnostic)
      if (read.value === null) return unreadable(`nothing is kept under ${digest}`)
      const parsed = readFixedLayers(read.value)
      if (parsed === null) return unreadable(`the text kept under ${digest} holds no layers`)
      if (layers.size >= HELD) layers.clear()
      layers.set(key, parsed)
      return { kind: 'read', layers: parsed, digest }
    },
  }
}
