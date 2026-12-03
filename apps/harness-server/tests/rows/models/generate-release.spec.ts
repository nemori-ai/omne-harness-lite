// @module-tag slow
// Starts the release tree: an agent makes an image with Models generate. The call goes to the
// background at once. The image is stored in media and held; the tool result shows it to the person
// as a block the model does not see, and the model reads a receipt in the reminder that brings the
// outcome back. The usage records count its tokens and cost; another tenant cannot read the image.
import { describe, expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { askerIn, plannedFollowing, type PlannedCall } from '../../support/planned-calls.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  toolLedgerText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { digestOf, mediaClientOf, noisePng, stranger } from '../media-access/support.ts'
import { answersOf, usable } from './support.ts'

const PROMPT = 'models-generate-prompt: a lighthouse at dusk'
const PICTURE = noisePng(8, 6)
const BASE64 = Buffer.from(PICTURE).toString('base64')
// One completed image, as OpenRouter streams it; the keep-alive comment before it is read past.
const STREAM = [
  ': OPENROUTER PROCESSING',
  `data: ${JSON.stringify({
    type: 'image_generation.completed',
    b64_json: BASE64,
    media_type: 'image/png',
    usage: { prompt_tokens: 15, completion_tokens: 824, total_tokens: 839, cost: 0.024795 },
  })}`,
  'data: [DONE]',
  '',
].join('\n\n')

const direct = (command: string, params: Record<string, unknown>, intent?: string) =>
  ({
    tool: 'Models',
    command,
    params,
    ...(intent === undefined ? {} : { intent }),
  }) satisfies PlannedCall

const OPENROUTER = { kind: 'asset', category: 'model-provider', name: 'openrouter' } as const
const IMAGE_MODEL = 'openai/gpt-image-2.6-flare'

/** Turns the image model on for the tenant, as the switch on the models block of the asset page does:
 * the release keeps generation models off until a tenant turns one on. */
async function turnOn(tree: ReleaseTree, tenant: TenantId) {
  const assets = tree.clients.assets
  const described = await assets['describe-setting']({
    tenant,
    owner: OPENROUTER,
    item: 'model-switches',
  })
  if (described.outcome !== 'succeeded') throw new Error(`describe: ${described.outcome}`)
  const on = { kind: 'boolean', value: true } as const
  const switches = {
    kind: 'object',
    entries: [
      { key: 'generation', value: { kind: 'object', entries: [{ key: IMAGE_MODEL, value: on }] } },
    ],
  } as const
  const written = await assets['set-setting']({
    tenant,
    owner: OPENROUTER,
    item: 'model-switches',
    operation: 'turn-on-the-image-model',
    expectedRevision: described.body.item.revision,
    value: { kind: 'ordinary', value: switches },
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}

/** The gateway draws for an image request and plans for the rest; it keeps what each side was sent. */
function drawing() {
  const images: string[] = []
  const chats: string[] = []
  const script: GatewayScript = request => {
    const body = JSON.parse(request.rawBody) as Record<string, unknown>
    if (typeof body['prompt'] === 'string' && !('messages' in body)) {
      images.push(request.rawBody)
      return { status: 200, contentType: 'text/event-stream', body: STREAM }
    }
    chats.push(request.body)
    return plannedFollowing(request)
  }
  return { script, images, chats }
}

describe('Models generate on the release tree (C3, C4, C9)', () => {
  it(
    'stores the image and holds it, shows it to the person only, and gives the model a receipt with the usage and cost',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const { script, images, chats } = drawing()
      const options = {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const tenant = tenantOf(savedTenant(tree.home))
        await turnOn(tree, tenant)
        const ask = askerIn(tree)
        const model = usable(await ask(session, [direct('search', { kind: 'generation' })]))
        expect(model).toBe(IMAGE_MODEL)

        const parameters = { prompt: PROMPT, quality: 'low', aspectRatio: '1:1' }
        await ask(session, [direct('generate', { model, parameters }, 'draw a lighthouse')])
        const reminders = await pollUntil(
          'the outcome of the generate to come back to the session',
          async () =>
            (await historyOf(tree, session)).filter(
              entry =>
                entry.kind === 'message.system_reminder' &&
                textsOf(entry).some(text => text.includes('done Models generate')),
            ),
          found => found.length > 0,
        )

        // C3: one request on the images interface, its parameters under their wire names.
        expect(images.map(raw => JSON.parse(raw) as unknown)).toEqual([
          { model, prompt: PROMPT, quality: 'low', aspect_ratio: '1:1', stream: true },
        ])

        const ref = {
          storage: expect.any(String),
          key: expect.any(String),
          mediaType: 'image/png',
          bytes: String(PICTURE.byteLength),
          digest: digestOf(PICTURE),
        }
        // C4: the model reads a receipt naming each image, its facts, the usage and the cost.
        const [receipt] = answersOf(textsOf(reminders).join('\n'), 'generate')
        expect(receipt).toEqual({
          model,
          products: [
            { kind: 'image', ref, facts: { kind: 'image', widthPixels: 8, heightPixels: 6 } },
          ],
          usage: expect.arrayContaining([
            { name: 'input', state: 'known', lexeme: '15', unit: 'token' },
            { name: 'output', state: 'known', lexeme: '824', unit: 'token' },
          ]),
          cost: [expect.objectContaining({ state: 'known', lexeme: '0.024795' })],
        })
        const products = (receipt?.['products'] ?? []) as { ref: Record<string, string> }[]
        const held = products[0]?.ref ?? {}

        // The tool result shows the image to the person only; neither it nor the session keeps
        // its bytes or where it came from.
        const ledger = toolLedgerText(tree.storageRoot)
        expect(ledger).toContain('"id":"Models.generate.0"')
        expect(ledger).toMatch(
          /"id":"Models\.generate\.0","visibility":\{"toHuman":true,"toModel":false\}/u,
        )
        const history = JSON.stringify(await historyOf(tree, session))
        for (const kept of [ledger, history]) {
          expect(kept).not.toContain(BASE64.slice(0, 48))
          expect(kept).not.toContain('openrouter.ai')
        }
        const woken = chats.filter(body => body.includes('done Models generate'))
        expect(woken.length).toBeGreaterThan(0)
        for (const body of woken) expect(body).not.toContain('image_url')

        // C3: media keeps the image for this tenant; another tenant reads nothing of it.
        const own = mediaClientOf(tree.port, tree.home)
        expect(await own.client['describe-media']({ tenant, ref: held as never })).toMatchObject({
          outcome: 'succeeded',
          body: { state: 'held', facts: { kind: 'image', widthPixels: 8, heightPixels: 6 } },
        })
        const other = await stranger(tree)
        expect(
          await other.client['describe-media']({ tenant: other.tenant, ref: held as never }),
        ).toEqual({ outcome: 'not-found', body: {} })

        // C9: the usage records of the session hold the generation, with its tokens and cost.
        const span = [
          '--since',
          new Date(Date.now() - 3_600_000).toISOString(),
          '--before',
          new Date(Date.now() + 3_600_000).toISOString(),
        ]
        type Entry = { source: string; consumer: { purpose: string } }
        type Page = { body: { entries: Entry[]; next: string | null } }
        const entries: Entry[] = []
        for (
          let after: string | null = null, pages = 0;
          pages === 0 || after !== null;
          pages += 1
        ) {
          const more = after === null ? [] : ['--after', after]
          const read = await tree.cli([
            'list-usage-records',
            ...span,
            '--session',
            session,
            ...more,
          ])
          const page = (JSON.parse(read.stdout) as Page).body
          entries.push(...page.entries)
          after = page.next
        }
        const generation = entries.filter(
          entry => entry.source === 'model' && entry.consumer.purpose === 'generate',
        )
        expect(generation).toHaveLength(1)
        expect(JSON.stringify(generation[0])).toContain('"824"')
        expect(JSON.stringify(generation[0])).toContain('0.024795')
      })
      expect(exitCode).toBe(0)
    },
  )
})
