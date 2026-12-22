import { expectTypeOf, it } from 'vitest'
import type {
  ContextWindow,
  CostLookupState,
  DispatchEffort,
  DispatchRecord,
  LateProductsState,
  LlmModelRequest,
  lateProductsOf,
  ModelDispatchFact,
  ModelDispatchFacts,
  ModelDispatchFactsPage,
  ModelDispatchFactsQuery,
} from '@omne-harness/model-contract'

it('a dispatch fact names the call, the consumer and the adoptions, and carries no body', () => {
  expectTypeOf<keyof ModelDispatchFact>().toEqualTypeOf<
    | 'cache'
    | 'call'
    | 'dispatch'
    | 'consumer'
    | 'profile'
    | 'supplier'
    | 'contextWindow'
    | 'instants'
    | 'send'
    | 'outcome'
    | 'connectRetries'
    | 'account'
    | 'costLookup'
    | 'effort'
    | 'keepAlive'
    | 'batch'
  >()
  expectTypeOf<ModelDispatchFact['effort']>().toEqualTypeOf<DispatchEffort | undefined>()
  expectTypeOf<ModelDispatchFact['costLookup']>().toEqualTypeOf<CostLookupState>()
  expectTypeOf<CostLookupState>().toEqualTypeOf<
    'not-needed' | 'pending' | 'found' | 'not-found' | 'no-request-id'
  >()
  expectTypeOf<ModelDispatchFact['contextWindow']>().toEqualTypeOf<ContextWindow | null>()
  expectTypeOf<LlmModelRequest['contextWindow']>().toEqualTypeOf<ContextWindow | undefined>()
})

it('the read takes a query and answers a page with the undated count', () => {
  expectTypeOf<ModelDispatchFactsQuery['order']>().toEqualTypeOf<'ascending' | 'descending'>()
  expectTypeOf<ModelDispatchFactsPage['undated']>().toEqualTypeOf<number>()
  expectTypeOf<
    Parameters<ModelDispatchFacts<unknown>['list']>[0]
  >().toMatchTypeOf<ModelDispatchFactsQuery>()
})

it('where the products of a job that outlived its call stand is read from its dispatch', () => {
  expectTypeOf<LateProductsState>().toEqualTypeOf<'none' | 'following' | 'undelivered' | 'closed'>()
  expectTypeOf<typeof lateProductsOf>().toEqualTypeOf<
    (record: DispatchRecord) => LateProductsState
  >()
})
