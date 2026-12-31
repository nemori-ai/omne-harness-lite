import type { ContentReference } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import type {
  Adoption,
  MediaMeasurementFact,
  ModelFault,
  Supplier,
  TransportFailure,
} from '@omne-harness/model-contract'
import type {
  CostLookupAnswer,
  JobHandle,
  ModelTransport,
  TransportFact,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import {
  createNetworkResources,
  createPiTransport,
  type DiagnosticObserver,
  type NetworkConfig,
  type NetworkResources,
  type PiCredentialSlot,
  type PiRoute,
  type PiTransportConfig,
  type ProxyConfig,
} from '@omne-harness/pi-ai-transport'
import type {
  PiChatBinding,
  PiFamilyBinding,
  PiFamilyContributions,
  PiMaterializedMedia,
  PiProtocolFrame,
  PiResponseDecoder,
} from '@omne-harness/pi-ai-transport'
import { expectTypeOf, it } from 'vitest'

it('a protocol frame is either a data value or the end marker', () => {
  expectTypeOf<PiProtocolFrame>().toEqualTypeOf<
    Readonly<{ kind: 'data'; value: JsonValue }> | Readonly<{ kind: 'end-marker' }>
  >()
})

it('a decoder turns frames and the end into transport facts or a model fault', () => {
  expectTypeOf<PiResponseDecoder['accept']>().parameters.toEqualTypeOf<[PiProtocolFrame]>()
  expectTypeOf<ReturnType<PiResponseDecoder['accept']>>().toEqualTypeOf<
    Outcome<readonly TransportFact[], ModelFault>
  >()
  expectTypeOf<ReturnType<PiResponseDecoder['end']>>().toEqualTypeOf<
    Outcome<readonly TransportFact[], ModelFault>
  >()
})

it('materialized media lends bytes with its reference and measurement', () => {
  expectTypeOf<PiMaterializedMedia>().toEqualTypeOf<
    Readonly<{
      reference: ContentReference
      mime: string
      bytes: Uint8Array
      measurement: MediaMeasurementFact
    }>
  >()
})

it('a binding fixes supplier and adoption and owns its release', () => {
  expectTypeOf<PiFamilyBinding['supplier']>().toEqualTypeOf<Supplier>()
  expectTypeOf<PiFamilyBinding['adoption']>().toEqualTypeOf<Adoption>()
  expectTypeOf<PiChatBinding['createDecoder']>().returns.toEqualTypeOf<PiResponseDecoder>()
  expectTypeOf<PiFamilyBinding['release']>().returns.toEqualTypeOf<Promise<void>>()
})

it('acquire selects one supplier under a cancel signal, by its adoption or by the name of its record', () => {
  expectTypeOf<PiFamilyContributions['acquire']>().parameters.toEqualTypeOf<
    [Supplier, AbortSignal, ('adoption' | 'name' | undefined)?]
  >()
  expectTypeOf<PiFamilyContributions['acquire']>().returns.toEqualTypeOf<
    Promise<Outcome<PiFamilyBinding, TransportFailure>>
  >()
})

it('the factory takes the configuration and gives a model transport, the cost lookup and its own close', () => {
  expectTypeOf(createPiTransport).parameters.toEqualTypeOf<[PiTransportConfig]>()
  expectTypeOf(createPiTransport).returns.toEqualTypeOf<
    Readonly<{
      transport: ModelTransport
      lookupCost(
        supplier: Supplier,
        asked: Readonly<{ request: string; job: JobHandle | null }>,
        signal: AbortSignal,
      ): Promise<CostLookupAnswer>
      close(): Promise<void>
    }>
  >()
})

it('a route names its endpoints by interface, its accounting, auth, product hosts and upload store, and the credential slot reads the secrets by item or nothing', () => {
  expectTypeOf<PiRoute>().toEqualTypeOf<
    Readonly<{
      endpoints: Readonly<
        Partial<
          Record<
            | 'chat-completions'
            | 'messages'
            | 'responses'
            | 'decisions'
            | 'decisions-v1'
            | 'live-sessions'
            | 'live-sessions-direct'
            | 'images'
            | 'queue'
            | 'videos'
            | 'speech'
            | 'transcriptions'
            | 'completions-media'
            | 'embeddings'
            | 'embeddings-jina'
            | 'rerank'
            | 'rerank-jina',
            Readonly<{ url: string; endMarker: string | null; requestEncoding?: 'gzip' }>
          >
        >
      >
      accounting: Readonly<{
        place: string
        costUnit: string
        generation?: Readonly<{ requestHeader: string; path: string }>
        prices?: Readonly<{ url: string; query: string }>
      }>
      auth: Readonly<{ kind: 'bearer' | 'key'; item: string }> | null
      productHosts?: readonly string[]
      uploads?: Readonly<{
        url: string
        hosts: readonly string[]
        lifetime: Readonly<{ header: string; field: string }>
      }>
      batches?: Readonly<{
        url: string
        paths: Readonly<Partial<Record<'chat-completions' | 'messages' | 'responses', string>>>
        cancels: boolean
        files?: string
        priceRatio?: string
      }>
    }>
  >()
  expectTypeOf<PiCredentialSlot['read']>().returns.toEqualTypeOf<
    ReadonlyMap<string, string> | undefined
  >()
  expectTypeOf<PiTransportConfig['routes']>().toEqualTypeOf<Readonly<Record<string, PiRoute>>>()
})

it('the network resources factory gives the resources that the transport configuration takes', () => {
  expectTypeOf(createNetworkResources).parameters.toEqualTypeOf<[NetworkConfig]>()
  expectTypeOf(createNetworkResources).returns.toEqualTypeOf<NetworkResources>()
  expectTypeOf<PiTransportConfig['network']>().toEqualTypeOf<NetworkResources>()
  expectTypeOf<NetworkResources['close']>().returns.toEqualTypeOf<Promise<void>>()
})

it('the network resources are an opaque handle: only close is reachable from the root types', () => {
  expectTypeOf<NetworkResources>().not.toHaveProperty('agent')
  expectTypeOf<NetworkResources>().not.toHaveProperty('inFlight')
  expectTypeOf<NetworkResources>().not.toHaveProperty('capacity')
  expectTypeOf<NetworkResources>().not.toHaveProperty('diagnostics')
  expectTypeOf<NetworkResources>().not.toHaveProperty('tls')
  expectTypeOf<NetworkResources>().not.toHaveProperty('closed')
  expectTypeOf<Extract<keyof NetworkResources, string>>().toEqualTypeOf<'close'>()
  expectTypeOf<{ close(): Promise<void> }>().not.toExtend<NetworkResources>()
})

it('the network configuration names its proxy and its diagnostics observer with exported types', () => {
  expectTypeOf<NetworkConfig['proxy']>().toEqualTypeOf<ProxyConfig | undefined>()
  expectTypeOf<ProxyConfig>().toEqualTypeOf<Readonly<{ url: string; bypass: readonly string[] }>>()
  expectTypeOf<NonNullable<NetworkConfig['diagnostics']>>().toEqualTypeOf<
    Readonly<{ observer: DiagnosticObserver; maxPending: number }>
  >()
})
