import type { Context } from '@deepseek-ai/cordis'
import type {
  Actor,
  Asker,
  AttachAdjust,
  AttachInput,
  AttachMake,
  DrbId,
  DrbServices,
  FollowInput,
  NamedChange,
  Outcome,
  TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  createTenantCalls,
  localityKey,
  type Locality,
  type SlotAccess,
  type TenantCalls,
} from '../../locality/index.ts'

export const DRB_HELD_TOPIC = 'drb.held'

type Op =
  | 'moved'
  | 'subscribe'
  | 'unsubscribe'
  | 'attach'
  | 'attach-adjust'
  | 'attach-make'
  | 'use'
  | 'leave'
  | 'adjust'
  | 'release'
  | 'delete'
type Use = DrbServices['use']

const askerOf = (input: SlotAccess): Asker => {
  const tenant = tenantCodec.encode(input.tenant)
  if (!tenant.ok) throw new TypeError('drb: the tenant cannot be written')
  return { tenant: tenant.value as DrbTenantId, principal: input.principal }
}

const asked = <T>(input: SlotAccess): [Asker, Actor, string, T] => [
  askerOf(input),
  input['by'] as Actor,
  String(input['consumer']),
  input['input'] as T,
]

const closing = (input: SlotAccess): Parameters<DrbServices['close']['release']> => [
  askerOf(input),
  input['by'] as Actor,
  input['drb'] as DrbId,
  String(input['basis']),
]

/** Who uses which DRB, how a tenant's subscriptions stand and what is attached are brought to the facts by the process
 *  that holds the tenant: there one pass at a time runs for a consumer or a tenant, and one change of what is attached
 *  is judged and done before the next. A session's process asks it. */
export function usesAtHolder(local: DrbServices, ctx: Context): DrbServices {
  const held: { calls: TenantCalls<Op> | undefined } = { calls: undefined }
  const ops: Readonly<Record<Op, (input: SlotAccess) => Promise<unknown>>> = {
    moved: input =>
      local.use.moved(
        askerOf(input),
        input['by'] as Actor,
        String(input['consumer']),
        input['to'] as DrbId | null,
      ),
    subscribe: input => local.use.subscribe(askerOf(input), input['input'] as FollowInput),
    unsubscribe: input => local.use.unsubscribe(askerOf(input), input['input'] as FollowInput),
    attach: input => local.attached.change(...asked<AttachInput>(input)),
    'attach-adjust': input => local.attached.adjust(...asked<AttachAdjust>(input)),
    'attach-make': input => local.attached.make(...asked<AttachMake>(input)),
    use: input =>
      local.use.use(
        askerOf(input),
        input['by'] as Actor,
        String(input['consumer']),
        input['drb'] as DrbId,
        String(input['request']),
      ),
    leave: input =>
      local.use.leave(
        askerOf(input),
        input['by'] as Actor,
        String(input['consumer']),
        String(input['request']),
      ),
    adjust: input =>
      local.manage.adjust(
        askerOf(input),
        input['by'] as Actor,
        input['drb'] as DrbId,
        Number(input['expected']),
        input['change'] as NamedChange,
      ),
    release: input => local.close.release(...closing(input)),
    delete: input => local.close.delete(...closing(input)),
  }
  ctx.inject([localityKey], function drbAtHolder(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const calls = createTenantCalls<Op>({
        locality,
        topic: DRB_HELD_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops,
      })
      held.calls = calls
      return () => {
        held.calls = undefined
        calls.withdraw()
      }
    }, 'drb.at-holder')
  })

  async function called<T>(
    op: Op,
    asker: Asker,
    rest: Readonly<Record<string, unknown>>,
    here: () => Promise<Outcome<T>>,
  ): Promise<Outcome<T>> {
    const { calls } = held
    const tenant = tenantCodec.parse(asker.tenant)
    if (calls === undefined || !tenant.ok) return here()
    const asked = await calls.call(op, {
      ...rest,
      principal: asker.principal,
      tenant: tenant.value,
    })
    if (asked.kind === 'answered') return asked.answer as Outcome<T>
    if (asked.kind === 'unknown') return { kind: 'unknown' }
    return { kind: 'basis-unavailable', reason: 'the holder of the tenant cannot be asked' }
  }

  const use: Use = {
    ...local.use,
    moved: (asker, by, consumer, to) =>
      called('moved', asker, { by, consumer, to }, () => local.use.moved(asker, by, consumer, to)),
    subscribe: (asker, input) =>
      called('subscribe', asker, { input }, () => local.use.subscribe(asker, input)),
    unsubscribe: (asker, input) =>
      called('unsubscribe', asker, { input }, () => local.use.unsubscribe(asker, input)),
    use: (asker, by, consumer, drb, request) =>
      called('use', asker, { by, consumer, drb, request }, () =>
        local.use.use(asker, by, consumer, drb, request),
      ),
    leave: (asker, by, consumer, request) =>
      called('leave', asker, { by, consumer, request }, () =>
        local.use.leave(asker, by, consumer, request),
      ),
  }
  const manage: DrbServices['manage'] = {
    ...local.manage,
    adjust: (asker, by, drb, expected, change) =>
      called('adjust', asker, { by, drb, expected, change }, () =>
        local.manage.adjust(asker, by, drb, expected, change),
      ),
  }
  const close: DrbServices['close'] = {
    ...local.close,
    release: (asker, by, drb, basis) =>
      called('release', asker, { by, drb, basis }, () =>
        local.close.release(asker, by, drb, basis),
      ),
    delete: (asker, by, drb, basis) =>
      called('delete', asker, { by, drb, basis }, () => local.close.delete(asker, by, drb, basis)),
  }
  const attached: DrbServices['attached'] = {
    ...local.attached,
    change: (asker, by, consumer, input) =>
      called('attach', asker, { by, consumer, input }, () =>
        local.attached.change(asker, by, consumer, input),
      ),
    adjust: (asker, by, consumer, input) =>
      called('attach-adjust', asker, { by, consumer, input }, () =>
        local.attached.adjust(asker, by, consumer, input),
      ),
    make: (asker, by, consumer, input) =>
      called('attach-make', asker, { by, consumer, input }, () =>
        local.attached.make(asker, by, consumer, input),
      ),
  }
  return { ...local, manage, use, close, attached }
}
