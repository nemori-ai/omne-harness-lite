// @module-tag slow
// Starts the release tree: one Code program makes three images with Models.generate at once and
// keeps the reference of each. Each position under the Code call is a completed generate whose
// result holds its image for the person: what the desktop draws under the call.
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallReferences,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { digestOf, noisePng } from '../media-access/support.ts'
import { IMAGE_MODEL, turnOn } from './support.ts'

const PROMPTS = ['a lighthouse', 'a harbour', 'a boat'] as const
// One picture for each prompt, so that each is a medium of its own.
const PICTURES = new Map<string, Uint8Array>(
  PROMPTS.map((prompt, at) => [prompt, noisePng(6 + at, 4)]),
)

const streamOf = (picture: Uint8Array) =>
  `data: ${JSON.stringify({
    type: 'image_generation.completed',
    b64_json: Buffer.from(picture).toString('base64'),
    media_type: 'image/png',
    usage: { prompt_tokens: 12, completion_tokens: 272, cost: 0.011 },
  })}\n\ndata: [DONE]\n\n`

const PROGRAM = [
  `const prompts = ${JSON.stringify(PROMPTS)}`,
  'const made = await Promise.all(prompts.map(prompt =>',
  `  Models.generate({ model: ${JSON.stringify(IMAGE_MODEL)}, parameters: { prompt, quality: 'low' } }),`,
  '))',
  'return made.map(one => one.products[0].ref.digest)',
].join('\n')

/** One operation of `tool/v1` over HTTP, as the desktop asks it. */
async function toolAsk(tree: ReleaseTree, operation: string, body: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${String(tree.port)}/api/tool/v1/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(tree.home)}`,
      'omne-message-id': `m-${Math.random().toString(36).slice(2)}`,
      'omne-contract-revision': '3',
    },
    body: JSON.stringify({ tenant: savedTenant(tree.home), ...body }),
  })
  return (await response.json()) as { outcome: string; body: Record<string, unknown> }
}

describe('Models.generate from a Code program, on the release tree (C4, C7)', () => {
  it(
    'a program makes three images at once and keeps their references; each call under it holds its image for the person',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const agent = toolCallsByRequest(body => {
        const last = (
          JSON.parse(body) as { messages?: { role: string; content: unknown }[] }
        ).messages?.at(-1)
        if (last?.role !== 'user' || !JSON.stringify(last.content).includes('start: draw'))
          return []
        const call = { command: 'execute', intent: 'test call', code: PROGRAM }
        return [{ id: 'call_draw', tool: 'Code', arguments: JSON.stringify(call) }]
      })
      const script: GatewayScript = request => {
        const body = JSON.parse(request.rawBody) as Record<string, unknown>
        const picture = PICTURES.get(String(body['prompt']))
        if (picture === undefined || 'messages' in body) return agent(request)
        return { status: 200, contentType: 'text/event-stream', body: streamOf(picture) }
      }
      const exitCode = await onReleaseTree(
        // Three generations of one program hold a share of the tenant each at once.
        { script, permission: 'bypass-permissions', unacknowledgedResults: 8 },
        async tree => {
          await turnOn(tree, tenantOf(savedTenant(tree.home)))
          const session = await tree.startSession('start: draw')
          const entries = await pollUntil(
            'the run of the program to end',
            () => historyOf(tree, session),
            seen => seen.some(entry => entry.kind === 'run.terminal'),
          )
          const result = toolResults(entries).find(text => text.includes('Code execute')) ?? ''
          expect(result, result).toContain('done Code execute')
          const value = JSON.parse(
            /\nresult:\n(.*)\ncalls:/su.exec(result)?.[1] ?? 'null',
          ) as unknown
          // C4: the program gets the value of each receipt.
          expect(value).toEqual(PROMPTS.map(prompt => digestOf(PICTURES.get(prompt)!)))

          // C7: the positions under the Code call, and the image each one's result holds.
          const [code] = toolCallReferences(tree.storageRoot, 'Code')
          const listed = await toolAsk(tree, 'list-call-children', {
            reference: code,
            cursor: null,
          })
          type Child = {
            tool: string
            command: string
            state: string
            media?: { kind: string; ref: { digest: string } }[]
          }
          const children = (listed.body['items'] ?? []) as Child[]
          expect(children.map(child => [child.tool, child.command, child.state])).toEqual(
            PROMPTS.map(() => ['Models', 'generate', 'completed']),
          )
          // Each position keeps the reference of the image its result showed the person.
          expect(children.map(child => child.media?.map(one => one.kind))).toEqual(
            PROMPTS.map(() => ['image']),
          )
          const digests = children.map(child => child.media?.[0]?.ref.digest)
          expect([...digests].sort()).toEqual([...(value as string[])].sort())
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
