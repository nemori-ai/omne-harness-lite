import { describe, expectTypeOf, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  LiveAnswerGiven,
  LiveHandshakeTarget,
  LiveMediaVia,
  LiveModelRequest,
  LiveNotOpened,
  LiveOffer,
  LiveProfile,
  ModelCallId,
  ModelLiveHandshake,
  Termination,
} from '@omne-harness/model-contract'

type Target = Readonly<{ tenant: TenantId; handshake: string; call: ModelCallId }>

describe('the handshake port of a direct live call (MD-71)', () => {
  it('takes the tenant, the reference, the call and the words of the handshake, and no other field', () => {
    expectTypeOf<LiveHandshakeTarget>().toEqualTypeOf<Target>()
    expectTypeOf<Parameters<ModelLiveHandshake['offer']>[0]>().toEqualTypeOf<LiveHandshakeTarget>()
    expectTypeOf<Parameters<ModelLiveHandshake['answer']>[0]>().toEqualTypeOf<
      LiveHandshakeTarget & Readonly<{ sdp: string }>
    >()
    expectTypeOf<Parameters<ModelLiveHandshake['notOpened']>[0]>().toEqualTypeOf<
      LiveHandshakeTarget & Readonly<{ reason: LiveNotOpened }>
    >()
    expectTypeOf<Parameters<ModelLiveHandshake['ended']>[0]>().toEqualTypeOf<
      LiveHandshakeTarget & Readonly<{ end: Termination['kind'] }>
    >()
  })

  it('answers an offer, an unknown reference or no basis; an answer given or not', () => {
    expectTypeOf<Awaited<ReturnType<ModelLiveHandshake['offer']>>>().toEqualTypeOf<LiveOffer>()
    expectTypeOf<LiveOffer['kind']>().toEqualTypeOf<'offer' | 'unknown-handshake' | 'unavailable'>()
    expectTypeOf<LiveAnswerGiven>().toEqualTypeOf<'given' | 'unknown-handshake' | 'unavailable'>()
    expectTypeOf<LiveNotOpened>().toEqualTypeOf<'rejected' | 'unreachable' | 'unknown'>()
  })

  it('lets a request go over the link or straight from a device, as the profile states', () => {
    expectTypeOf<LiveMediaVia>().toEqualTypeOf<'link' | 'direct'>()
    expectTypeOf<LiveProfile['media']>().toEqualTypeOf<readonly [LiveMediaVia, ...LiveMediaVia[]]>()
    expectTypeOf<LiveModelRequest['media']>().toEqualTypeOf<
      Readonly<{ via: 'link'; audio: string }> | Readonly<{ via: 'direct'; handshake: string }>
    >()
  })
})
