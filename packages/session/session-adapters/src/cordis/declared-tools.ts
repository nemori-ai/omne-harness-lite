import type { Access } from '@omne-harness/legal-identity'
import { readFixedLayers } from '@omne-harness/request-context-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type {
  SessionAdoptedRequests,
  SessionRequestContents,
} from '@omne-harness/session-cordis-contract'
import { layersNamedBy } from './adopted-fact.ts'

type Services = Readonly<{
  requests(): SessionAdoptedRequests<unknown> | undefined
  contents(): SessionRequestContents<unknown> | undefined
}>
type Asked = Readonly<{ access: Access<unknown>; session: SessionId }>

/** The tools the request this session adopted last declares to the model, or the request a forked session continues; undefined when that cannot be read. */
export async function declaredToolsOf(
  services: Services,
  asked: Asked,
): Promise<readonly string[] | undefined> {
  try {
    const requests = services.requests()
    const contents = services.contents()
    if (requests === undefined || contents === undefined) return undefined
    let saved = await requests.readAdoptedRequest(asked)
    if (saved.kind === 'value' && saved.value === null)
      saved = await requests.readAdoptedRequest({ ...asked, inherited: true })
    if (saved.kind !== 'value' || saved.value === null) return undefined
    const digest = layersNamedBy(saved.value)
    if (digest === null) return undefined
    const kept = await contents.read({ ...asked, digest })
    const layers = kept.kind === 'value' && kept.value !== null ? readFixedLayers(kept.value) : null
    return layers?.bindings.map(bound => bound.name)
  } catch {
    return undefined
  }
}
