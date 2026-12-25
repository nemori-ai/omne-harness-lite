// @module-tag slow
// Every definition the release brings, of every category there is, keeps its name (C2, C4): a tenant's publish under it is
// refused with one reason and writes nothing, the look ahead says the same, and one held already is out and says why.
import {
  capabilityId,
  readBodyText,
  type JsonValue,
  type PublishContent,
} from '@omne-harness/assets'
import { assetCategoriesKey, assetPublishingKey } from '@omne-harness/assets-cordis-contract'
import type {
  AssetCategoriesService,
  AssetPublishingService,
} from '@omne-harness/assets-cordis-contract/cordis'
import { createTenantPublisher } from '@omne-harness/assets-local'
import { answerExtensions } from '@omne-harness/assets-tools'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ConverterDefinitions } from '@omne-harness/media-contract'
import { mediaConverterDefinitionsKey } from '@omne-harness/media-cordis-contract/cordis'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { writeJsonText } from '@omne-harness/json-text'
import { expect, it } from 'vitest'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { tenantAssetsKey } from '../../../src/rows/tenant-assets/service.ts'
import { bindReleaseExtensions } from '../../../src/rows/tool-bindings/extensions.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'

const LIMITS = {
  maxBytes: 4096,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 32,
  maxStringLength: 512,
  maxNumberLength: 20,
}
/** A body as the assets read it: from text. */
function read(value: unknown): JsonValue {
  const text = readBodyText(writeJsonText(value as never), LIMITS)
  if (text.kind !== 'ok') throw new Error(text.kind)
  return text.value
}
// What is published under the name is never looked at: neither of these is a sound definition of any category.
const EMPTY: JsonValue = { kind: 'object', entries: [] }
const NO_FILES: PublishContent = {
  kind: 'directory',
  from: { manifest: () => expect.fail('read'), open: () => expect.fail('read') },
}

it(
  'no category lets a tenant take the name of what the release brings',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const tenant = tenantOf(tenantRef)
      const session = await tree.startSession('hello')
      const issued = sessionWorkIssuerOf(tree.env)({ tenant, session })
      if ('failure' in issued) throw new Error('failed to issue work principal')
      const principal = issued.ok
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const publishing = tree.scope.get(assetPublishingKey) as AssetPublishingService
      const extensions = bindReleaseExtensions(
        tree.scope,
        { tenant, principal, request: {} as never } as never,
        { context: { signal: new AbortController().signal } } as never,
      )
      const ask = async (command: string, params: Record<string, unknown>) => {
        const said = await answerExtensions({ command, params } as never, extensions.context)
        return 'ok' in said ? said.ok : callFailureText('OmneExtensions', said.failure)
      }

      const official = categories.official()
      if (official === 'unavailable') throw new Error('the official layer cannot be read')
      const covered = new Set(official.map(({ capability }) => capability.category))
      const wrong: string[] = []
      for (const [index, { capability }] of official.entries()) {
        const { category, name } = capability
        const at = `${category} ${name}`
        const listing = categories.view.describe(category, tenantRef)
        const creation =
          listing !== undefined && 'creation' in listing ? listing.creation : undefined
        // Nothing of a closed category is made here, under whatever name: that is the first thing said.
        const says =
          creation === 'none'
            ? 'creation-closed'
            : `irreplaceable-official: ${at} is held on the official layer`
        const described = () => tree.clients.assets['describe-asset']({ tenant, category, name })
        const before = JSON.stringify(await described())
        const content =
          creation === 'directory' ? NO_FILES : ({ kind: 'data', body: EMPTY } as const)
        const request = { tenant: tenantRef, principal, capability, content }
        const answers = {
          publish: await publishing.publish({ ...request, operationId: `take-${String(index)}` }),
          check: await publishing.check(request),
        }
        for (const [asked, answer] of Object.entries(answers))
          if (answer.kind !== 'invalid' || !answer.reason.startsWith(says))
            wrong.push(`${at}, ${asked}: ${JSON.stringify(answer)}`)
        if (JSON.stringify(await described()) !== before) wrong.push(`${at}: something was written`)
      }
      expect(wrong).toEqual([])
      expect([...covered].sort(), 'categories the release brings definitions of').toEqual(
        expect.arrayContaining(['LoopDefinition', 'converter', 'model-provider', 'tool']),
      )
      console.log(
        `${String(official.length)} official definitions of ${[...covered].sort().join(', ')}`,
      )

      // C4: one held already, as a release that comes to bring the same name finds it: put past the publish, straight into the store.
      const store = await tree.scope.get(tenantAssetsKey)?.open(tenantRef)
      if (store === undefined) throw new Error('the assets of the tenant cannot be opened')
      const voice = capabilityId('converter', 'voice')
      if (!voice.ok) throw new Error('voice is no name')
      const body = treeOf({
        kind: 'voice',
        engine: 'voice.mine',
        parameters: {},
        egress: { kind: 'in-process' },
      })
      const placed = await createTenantPublisher(store, tenantRef).publish({
        operationId: 'held-before',
        capability: voice.id,
        content: { kind: 'data', body: read(body) },
      })
      expect(placed.kind).toBe('published')
      const converters = tree.scope.get(mediaConverterDefinitionsKey) as ConverterDefinitions
      const asker = tenantCodec.parse(tenantRef)
      if (!asker.ok) throw new Error(tenantRef)
      expect(
        await converters.resolve({ tenant: asker.value, mediaType: 'audio/wav' }),
      ).toMatchObject({ ok: { definition: { name: 'voice' }, engine: 'voice.transcribe' } })
      const page = await tree.clients.assets['describe-asset']({
        tenant,
        category: 'converter',
        name: 'voice',
      })
      expect(page).toMatchObject({
        body: { standing: { kind: 'filtered', reason: 'blocked', by: 'official' } },
      })
      const shown = await ask('show', { category: 'converter', name: 'voice' })
      expect(shown).toContain('[not in effect]')
      expect(shown).toContain('the deployment brings one of this name')
    })
    expect(exitCode).toBe(0)
  },
)
