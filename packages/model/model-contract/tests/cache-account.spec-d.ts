import { expectTypeOf, it } from 'vitest'
import type {
  AssembledContent,
  AssembledModelInput,
  CacheAccount,
  CacheLoss,
  CacheLossPart,
  ChainBasis,
  ContinuedCall,
  DeclaredChange,
  DispatchRecord,
  FollowUp,
  LayerMark,
  LlmModelRequest,
  MaterializationReceipt,
  ModelCallId,
  OwnChange,
  PlacedMark,
  RequestChain,
  WireLayer,
  WirePrefix,
  WireRecord,
  WireRelation,
} from '@omne-harness/model-contract'
import type { ContinuedPrefix, TransportDispatch } from '@omne-harness/model-contract/provider'

it('an assembled input states its chain with no default, over the content the rules and meters read', () => {
  expectTypeOf<AssembledModelInput>().toExtend<AssembledContent>()
  expectTypeOf<Exclude<keyof AssembledModelInput, keyof AssembledContent>>().toEqualTypeOf<
    'followUp' | 'change' | 'continues'
  >()
  expectTypeOf<AssembledModelInput['followUp']>().toEqualTypeOf<FollowUp>()
  expectTypeOf<FollowUp>().toEqualTypeOf<'expected' | 'opening' | 'none'>()
  expectTypeOf<AssembledModelInput['change']>().toEqualTypeOf<DeclaredChange>()
  expectTypeOf<DeclaredChange>().toEqualTypeOf<
    'none' | 'system-prompt' | 'tool-set' | 'compaction' | 'extension' | 'withdrawn' | 'media-heard'
  >()
  expectTypeOf<AssembledModelInput['continues']>().toEqualTypeOf<ModelCallId | null>()
  expectTypeOf<LlmModelRequest['chain']>().toEqualTypeOf<RequestChain | undefined>()
  expectTypeOf<RequestChain['basis']>().toEqualTypeOf<ChainBasis | undefined>()
  expectTypeOf<ChainBasis['kind']>().toEqualTypeOf<'known' | 'unreadable'>()
})

it('a fingerprint has a fixed number of members, whatever the length of the history', () => {
  expectTypeOf<keyof WirePrefix>().toEqualTypeOf<
    'blocks' | 'whole' | 'tools' | 'system' | 'marks' | 'bytes'
  >()
  expectTypeOf<WirePrefix['tools']>().toEqualTypeOf<LayerMark>()
  expectTypeOf<WirePrefix['marks']>().toEqualTypeOf<readonly PlacedMark[]>()
  expectTypeOf<MaterializationReceipt['wire']>().toEqualTypeOf<WireRecord | undefined>()
  expectTypeOf<WireRecord['relation']>().toEqualTypeOf<WireRelation>()
  expectTypeOf<WireRecord['own']>().toEqualTypeOf<readonly OwnChange[] | undefined>()
  expectTypeOf<Extract<WireRelation, { kind: 'diverges' }>['layer']>().toEqualTypeOf<WireLayer>()
  expectTypeOf<TransportDispatch['continued']>().toEqualTypeOf<ContinuedPrefix | undefined>()
})

it('a cache account is measured in four parts or unmeasured, and every loss names one of four causes', () => {
  expectTypeOf<CacheAccount['kind']>().toEqualTypeOf<'measured' | 'unmeasured'>()
  expectTypeOf<Extract<CacheAccount, { kind: 'measured' }>['lost']>().toEqualTypeOf<
    readonly CacheLossPart[]
  >()
  expectTypeOf<CacheLossPart['cause']>().toEqualTypeOf<CacheLoss>()
  expectTypeOf<CacheLoss>().toEqualTypeOf<'declared' | 'expired' | 'upstream' | 'unexplained'>()
  expectTypeOf<CacheLossPart['change']>().toEqualTypeOf<
    DeclaredChange | OwnChange | 'effort-changed' | null
  >()
  expectTypeOf<DispatchRecord['cache']>().toEqualTypeOf<CacheAccount | undefined>()
  expectTypeOf<DispatchRecord['continued']>().toEqualTypeOf<ContinuedCall | undefined>()
})
