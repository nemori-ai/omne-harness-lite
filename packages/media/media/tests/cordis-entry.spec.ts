import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  createMemoryByteStore,
  createMemoryMediaIndex,
  createMemoryMedium,
  detectBySignature,
} from '@omne-harness/media-contract/testing'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  MediaImageService,
  MediaConverterDefinitionsService,
  MediaIndexService,
  MEDIA_ENGINES_POINT,
  mediaEnginesKey,
  mediaEnginesPlugin,
  mediaKey,
  mediaStoresKey,
  mediaStoresPlugin,
} from '@omne-harness/media-cordis-contract/cordis'
import { createMediaPlugin } from '@omne-harness/media/cordis'
import { createScriptedEngine } from '@omne-harness/media-contract/testing'
import { holdEngine, type ConverterEngine } from '@omne-harness/media-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import { CONFIG, T1, T2, digestOf, fakeImage, holder, png, tenantText, wav } from './world.ts'

const cordisEntry = await import('@omne-harness/media/cordis')

class Index extends MediaIndexService {
  private readonly port = createMemoryMediaIndex()
  readonly insertUploading = this.port.insertUploading
  readonly attachWrite = this.port.attachWrite
  readonly readUpload = this.port.readUpload
  readonly advance = this.port.advance
  readonly stageOrMerge = this.port.stageOrMerge
  readonly holdIfLive = this.port.holdIfLive
  readonly readLive = this.port.readLive
  readonly markDeleting = this.port.markDeleting
  readonly markDeletingIfExpired = this.port.markDeletingIfExpired
  readonly listDeleting = this.port.listDeleting
  readonly earliestExpiry = this.port.earliestExpiry
  readonly dropRow = this.port.dropRow
  readonly recordRepresentation = this.port.recordRepresentation
  readonly readRepresentation = this.port.readRepresentation
}
class Image extends MediaImageService {
  private readonly port = fakeImage().codec
  readonly probe = this.port.probe
  readonly fit = this.port.fit
}
class Definitions extends MediaConverterDefinitionsService {
  readonly resolve: MediaConverterDefinitionsService['resolve'] = async () =>
    succeed({
      kind: 'resolved',
      definition: { name: 'voice', revision: '1' },
      engine: 'voice.fixture',
      parameters: {},
      egress: { kind: 'in-process' },
    })
}
const HOLDER = holder('call-1')
const CLOCK = { now: () => '2026-10-19T00:00:00.000Z' }
const scopeOf = (tenant: TenantId) => ['tenant', tenantText(tenant)]

async function tree() {
  const ctx = new Context()
  const store = createMemoryByteStore(createMemoryMedium())
  await ctx.plugin(DynamisService)
  await ctx.plugin(mediaStoresPlugin)
  const index = await ctx.plugin(Index)
  await ctx.plugin(Image)
  const timer = { after: () => () => undefined }
  await ctx.plugin(
    createMediaPlugin({
      config: CONFIG,
      writeTo: store.name,
      timer,
      clock: CLOCK,
      detect: detectBySignature,
    }),
  )
  const stores = await ctx.plugin({
    name: 'memory-store',
    inject: [mediaStoresKey],
    apply: (inner: Context) => inner.mediaStores.register(store),
  })
  return { ctx, store, index, stores }
}
async function* one(bytes: Uint8Array) {
  yield bytes
}
const media = (ctx: Context) => {
  const service = ctx.get(mediaKey)
  if (service === undefined) throw new Error('the media service did not start')
  return service
}
const product = (ctx: Context) =>
  media(ctx).custody.put({
    tenant: T1,
    mediaType: 'image/png',
    bytes: one(png(4, 4)),
    holder: HOLDER,
  })

/** A voice of T1 committed in the tree; the answer asks for its representation, as T1. */
async function voice(ctx: Context) {
  const bytes = wav(8)
  const tenant = T1
  const uploads = media(ctx).uploads
  await uploads.begin({
    tenant,
    upload: 'voice-1',
    mediaType: 'audio/wav',
    bytes: bytes.byteLength,
  })
  for (let at = 0, sequence = 0; at < bytes.byteLength; at += CONFIG.partBytes, sequence += 1)
    await uploads.append({
      tenant,
      upload: 'voice-1',
      sequence,
      part: bytes.subarray(at, at + CONFIG.partBytes),
    })
  const committed = await uploads.commit({ tenant, upload: 'voice-1', digest: digestOf(bytes) })
  if ('failure' in committed) throw new Error(JSON.stringify(committed.failure))
  return async () => {
    const signal = new AbortController().signal
    const access = { tenant, principal: null }
    const answer = await media(ctx).representations.ensure({
      access,
      ref: committed.ok.ref,
      signal,
    })
    return 'ok' in answer ? answer.ok : answer.failure
  }
}
const engineOf = (name: string, engine: ConverterEngine) => ({
  name,
  inject: [mediaEnginesKey],
  apply: (inner: Context) => void inner.mediaEngines.register(engine),
})
/** What the loader of a tenant's plugin puts: the engine in the scope of that tenant. */
const tenantEngine = (name: string, engine: ConverterEngine, tenant: TenantId) => ({
  name,
  inject: ['dynamis'],
  apply(inner: Context) {
    const { name: key } = engine.declaration
    inner.dynamis.put(by => [
      {
        point: MEDIA_ENGINES_POINT,
        key,
        id: '',
        scope: scopeOf(tenant),
        rank: 0,
        digest: `${key}@${by.fiber}#${by.generation}`,
        item: holdEngine(engine),
      },
    ])
  },
})

describe('the media entry for Cordis', () => {
  it('exports the custody plugin only', () => {
    const cordis = cordisEntry as Record<string, unknown>
    expect(Object.keys(cordis).sort()).toEqual(['createMediaPlugin'])
  })

  it('keeps a product through the store, the index and the image port of the tree', async () => {
    const { ctx } = await tree()
    const bytes = png(2, 3)
    const put = await media(ctx).custody.put({
      tenant: T1,
      mediaType: 'image/png',
      bytes: one(bytes),
      holder: HOLDER,
    })
    if ('failure' in put) throw new Error(put.failure.kind)
    expect(put.ok.facts).toEqual({ kind: 'image', widthPixels: 2, heightPixels: 3 })
    const opened = await media(ctx).variants.open({ tenant: T1, ref: put.ok.ref, target: null })
    expect(opened).toMatchObject({ ok: { bytes } })
  })

  it('does not start without the registry and each port, and leaves with the port it reads', async () => {
    const ctx = new Context()
    const timer = { after: () => () => undefined }
    await ctx.plugin(
      createMediaPlugin({
        config: CONFIG,
        writeTo: 'memory',
        timer,
        clock: CLOCK,
        detect: detectBySignature,
      }),
    )
    await ctx.plugin(DynamisService)
    await ctx.plugin(mediaStoresPlugin)
    await ctx.plugin(Image)
    expect(ctx.get(mediaKey)).toBeUndefined()
    const index = await ctx.plugin(Index)
    expect(ctx.get(mediaKey)).toBeDefined()
    await index.dispose()
    expect(ctx.get(mediaKey)).toBeUndefined()
  })

  it('answers unavailable once the store new objects go to is withdrawn, and works again when it is back', async () => {
    const { ctx, store, stores } = await tree()
    await stores.dispose()
    expect(await product(ctx)).toEqual({ failure: { kind: 'unavailable', dependency: 'store' } })
    await ctx.plugin({
      name: 'memory-store-again',
      inject: [mediaStoresKey],
      apply: (inner: Context) => inner.mediaStores.register(store),
    })
    expect(await product(ctx)).toMatchObject({ ok: { ref: { storage: store.name } } })
  })

  it('answers unavailable while two stores have the name new objects go to, and works once one is withdrawn', async () => {
    const { ctx, store } = await tree()
    const second = await ctx.plugin({
      name: 'same-name',
      inject: [mediaStoresKey],
      apply: (inner: Context) =>
        inner.mediaStores.register(createMemoryByteStore(createMemoryMedium())),
    })
    expect(ctx.mediaStores.current()).toEqual([])
    expect(await product(ctx)).toEqual({ failure: { kind: 'unavailable', dependency: 'store' } })
    await second.dispose()
    expect(ctx.mediaStores.current()).toEqual([store])
    expect(await product(ctx)).toMatchObject({ ok: { ref: { storage: store.name } } })
  })

  it('makes a representation ready through the engines and the definitions of the tree, each read at the call', async () => {
    const { ctx } = await tree()
    const ensure = await voice(ctx)
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'basis-unavailable' })
    const definitions = await ctx.plugin(Definitions)
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    await ctx.plugin(mediaEnginesPlugin, { scopeOf })
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    const { engine, calls } = createScriptedEngine(
      async () => ({ kind: 'failed', reason: 'error' }),
      { name: 'voice.fixture' },
    )
    const contributor = await ctx.plugin(engineOf('voice-engine', engine))
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-error' })
    expect(calls).toHaveLength(1)
    await contributor.dispose()
    expect(ctx.mediaEngines.borrow('voice.fixture', T1)).toBeNull()
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    await definitions.dispose()
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'basis-unavailable' })
  })

  it('answers engine unavailable while two engines have the name the definition gives, and converts once one is withdrawn', async () => {
    const { ctx } = await tree()
    const ensure = await voice(ctx)
    await ctx.plugin(Definitions)
    await ctx.plugin(mediaEnginesPlugin, { scopeOf })
    const { engine, calls } = createScriptedEngine(
      async () => ({ kind: 'failed', reason: 'error' }),
      { name: 'voice.fixture' },
    )
    await ctx.plugin(engineOf('first', engine))
    const second = await ctx.plugin(engineOf('second', { ...engine }))
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    expect(calls).toHaveLength(0)
    await second.dispose()
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-error' })
    expect(calls).toHaveLength(1)
  })

  it("converts with a tenant's own engine for that tenant only", async () => {
    const { ctx } = await tree()
    const ensure = await voice(ctx)
    await ctx.plugin(Definitions)
    await ctx.plugin(mediaEnginesPlugin, { scopeOf })
    const { engine, calls } = createScriptedEngine(
      async () => ({ kind: 'failed', reason: 'error' }),
      { name: 'voice.fixture' },
    )
    const theirs = await ctx.plugin(tenantEngine('theirs', engine, T2))
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-unavailable' })
    await theirs.dispose()
    await ctx.plugin(tenantEngine('mine', engine, T1))
    expect(await ensure()).toEqual({ kind: 'failed', reason: 'engine-error' })
    expect(calls).toHaveLength(1)
  })
})
