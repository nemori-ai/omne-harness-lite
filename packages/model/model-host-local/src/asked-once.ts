import { NO_RESEND_RETRY_POLICY, type SupplierPort } from '@omne-harness/model'
import type {
  Access,
  Adoption,
  AskProblem,
  AskRefusal,
  FixedModelRequest,
  ModelFailure,
  ModelNeed,
  ModelProfile,
} from '@omne-harness/model-contract'
import { judgeModelRequest, type ModelProfiles } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'

export type AskedOnceOptions<P> = Readonly<{
  profiles: Pick<ModelProfiles<P>, 'resolve'>
  supplierOf: SupplierPort<P>
}>

/** The kinds whose request is one ask to one supplier, sent once. */
type AskedOnceKind = 'decisions' | 'embedding' | 'rerank'
type RequestOf<K extends AskedOnceKind> = Extract<FixedModelRequest, Readonly<{ kind: K }>>
type AskOf<K extends AskedOnceKind> = RequestOf<K>['ask']
type AskedOnce<K extends AskedOnceKind> = Readonly<{
  kind: K
  representation: Adoption
  /** Why a model of another kind, or of no profile, is not asked. */
  otherKind: string
  /** The ask as it is sent to a model of this profile, or every place of it the model does not take. */
  fit(
    profile: ModelProfile<K>['definition'],
    ask: AskOf<K>,
  ): Readonly<{ ask: AskOf<K>; problems: readonly AskProblem[] }>
}>

const invalid = (field: string, reason: string): { failure: ModelFailure } => ({
  failure: { kind: 'invalid', field, reason },
})

// Every model of these kinds takes text; what else an ask holds is judged part by part against the profile.
const textNeed = <K extends AskedOnceKind>(kind: K, representation: Adoption): ModelNeed<K> =>
  Object.freeze({
    kind,
    modalities: Object.freeze({ input: Object.freeze(['text'] as const) }),
    source: Object.freeze({
      owner: representation.owner,
      record: representation.name,
      revision: representation.revision,
      digest: representation.digest,
    }),
  }) as ModelNeed<K>

/** Forms the request of a kind that is asked once, on the profile its model resolves to; a model turned off answers excluded. */
export function preparesOnce<P, K extends AskedOnceKind>(
  options: AskedOnceOptions<P>,
  { kind, representation, otherKind, fit }: AskedOnce<K>,
) {
  const required = textNeed(kind, representation)
  return async ({
    principal,
    tenant,
    model,
    ask: given,
    source,
  }: Access<P> & Readonly<{ model: string; ask: AskOf<K>; source: Adoption }>): Promise<
    Outcome<RequestOf<K>, ModelFailure | AskRefusal>
  > => {
    const resolved = await options.profiles.resolve({ principal, tenant, route: model, required })
    if (!('ok' in resolved)) return resolved
    const resolution = resolved.ok
    if (resolution.kind === 'absent')
      return invalid('model', resolution.reason === 'unknown-name' ? otherKind : resolution.reason)
    const [reason] = resolution.reasons
    if (reason !== undefined) return invalid('model', reason)
    const { profile } = resolution
    const { ask, problems } = fit(profile.definition, given)
    const [first, ...more] = problems
    if (first !== undefined)
      return {
        failure: {
          kind: 'invalid',
          field: `ask/${first.at}`,
          reason: 'not-taken',
          problems: [first, ...more],
        },
      }
    const supplier = options.supplierOf({
      principal,
      tenant,
      profile,
      supplier: profile.definition.suppliers[0],
    })
    if (!('ok' in supplier)) return supplier
    const judged = judgeModelRequest(kind, {
      kind,
      profile: profile.adoption,
      suppliers: [supplier.ok],
      fallback: false,
      retryPolicy: NO_RESEND_RETRY_POLICY,
      ask,
      source,
    })
    return 'ok' in judged ? judged : invalid(judged.failure.field, judged.failure.reason)
  }
}
