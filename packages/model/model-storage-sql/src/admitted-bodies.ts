import type { FixedModelRequest, ModelCallId } from '@omne-harness/model-contract'
import { isJudgedModelRequest } from '@omne-harness/model-contract/provider'

const ADMITTED_BODIES = 16

type CallOf = Readonly<{ tenant: string; call: ModelCallId }>
type Settled = Readonly<{ kind: string; failure?: unknown }>

export type AdmittedBody = CallOf & Readonly<{ digest: string; request: FixedModelRequest }>

export const refOf = (body: AdmittedBody) => ({
  tenant: body.tenant,
  call: body.call,
  digest: body.digest,
})

const keyOf = (at: CallOf): string => JSON.stringify([at.tenant, at.call])

/** The judged requests this process admitted, by tenant and call: the send takes its request from here once, not from the store. */
export class AdmittedBodies {
  readonly #held = new Map<string, FixedModelRequest>()

  async around<S extends Settled>(
    admitted: AdmittedBody | null,
    released: CallOf | null,
    commit: () => Promise<S>,
  ): Promise<S> {
    if (released !== null) this.#held.delete(keyOf(released))
    const step = await commit()
    if (admitted !== null && step.kind === 'done' && step.failure === null) this.#keep(admitted)
    return step
  }

  take(at: CallOf): FixedModelRequest | undefined {
    const key = keyOf(at)
    const held = this.#held.get(key)
    this.#held.delete(key)
    return held
  }

  #keep(admitted: AdmittedBody): void {
    if (!isJudgedModelRequest(admitted.request)) return
    const key = keyOf(admitted)
    this.#held.delete(key)
    this.#held.set(key, admitted.request)
    if (this.#held.size <= ADMITTED_BODIES) return
    const oldest = this.#held.keys().next().value
    if (oldest !== undefined) this.#held.delete(oldest)
  }
}
