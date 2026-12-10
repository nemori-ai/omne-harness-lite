// @module-tag slow
// A tool a tenant's plugin brings gives back blocks, on the release tree (C11, TL-83): the picture it refers to is in
// the model's next request; bytes given inline and a reference of another tenant each fail the call and name the block.
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { lastMessageOf, lastResult, recoveryOf, toolsCall } from '../../support/tools-flow.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { mediaClientOf, noisePng, stranger } from '../media-access/support.ts'
import { uploaded } from '../media-intake/support.ts'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'gallery',
  summary: 'Shows pictures.',
  server: {
    members: [
      { point: 'tool.entry-sources', key: 'gallery__', module: 'tools.js', export: 'tools' },
    ],
  },
})

const TOOLS = `export function tools() {
  const params = { type: 'object', properties: { picture: { type: 'object' } }, required: ['picture'] }
  return {
    tools: {
      show: {
        summary: 'Shows a picture.',
        params,
        effect: 'read',
        modalities: ['image'],
        run: async input => ({ content: [{ kind: 'text', text: 'The picture asked for.' }, { kind: 'image', ref: input.picture }] }),
      },
      inline: {
        summary: 'Shows a picture by its bytes.',
        params,
        effect: 'read',
        modalities: ['image'],
        run: async () => ({ content: [{ kind: 'text', text: 'Here.' }, { kind: 'image', mediaType: 'image/png', inline: 'aGk=' }] }),
      },
    },
  }
}
`

// The picture each call names is the one the test set for it.
const pictures = new Map<string, unknown>()
const bodies: string[] = []
const script = toolCallsByRequest(body => {
  bodies.push(body)
  const last = lastMessageOf(body)
  const recovery = recoveryOf(last)
  if (recovery !== undefined)
    return [toolsCall(`read_${String(Date.now())}`, recovery.command, recovery.params)]
  if (last?.role !== 'user') return []
  const asked = /call (\w+) (\w+)/u.exec(JSON.stringify(last.content))
  if (asked === null) return []
  const [, tool, picture] = asked
  return [
    toolsCall(`call_${String(tool)}_${String(picture)}`, 'execute', {
      name: `gallery__${String(tool)}`,
      command: 'run',
      arguments: { picture: pictures.get(String(picture)) },
    }),
  ]
})

const imagesIn = (body: string): string[] =>
  [...body.matchAll(/"url":"(data:image\/png;base64,[^"]+)"/gu)].map(match => String(match[1]))

describe("a tool of a tenant's plugin that gives back a picture, on the release tree (C11)", () => {
  it(
    'the picture it refers to is in the model next request; inline bytes are refused; a reference of another tenant fails the call naming the block',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script, permission: 'bypass-permissions' },
        async tree => {
          const alice = tenantOf(savedTenant(tree.home))
          const mine = mediaClientOf(tree.port, tree.home)
          const png = noisePng(24, 16)
          const own = await uploaded(mine.client, mine.tenant, 'gallery-own', png)
          const frank = await stranger(tree)
          const other = noisePng(8, 8)
          const theirs = await uploaded(frank.client, frank.tenant, 'gallery-theirs', other)
          const refOf = ({ storage, key, mediaType, bytes, digest }: typeof own) => ({
            storage,
            key,
            mediaType,
            bytes,
            digest,
          })
          pictures.set('own', refOf(own))
          pictures.set('theirs', refOf(theirs))
          pictures.set('none', {})

          const session = await tree.startSession('hello')
          await endedRuns(tree, session, 1)
          const made = await uploadPlugin(tree.clients.assets, alice, 'gallery', {
            'plugin.json': MANIFEST,
            'tools.js': TOOLS,
          })
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')

          const before = bodies.length
          await sendInput(tree, session, 'call show own')
          const shown = await lastResult(tree, session, 2)
          expect(shown).toContain('The picture asked for.')
          const dataOf = (bytes: Uint8Array) =>
            `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`
          expect(bodies.slice(before).flatMap(imagesIn)).toContain(dataOf(png))

          await sendInput(tree, session, 'call inline none')
          expect(await lastResult(tree, session, 3)).toContain(
            'gallery__inline failed: block 2 of its content was refused (inline-media)',
          )

          await sendInput(tree, session, 'call show theirs')
          expect(await lastResult(tree, session, 4)).toContain(
            'gallery__show failed: block 2 of its content is a reference this call cannot hold',
          )
          // The picture shown before stays in the history; the other tenant's never reaches the model.
          expect(new Set(bodies.flatMap(imagesIn))).toEqual(new Set([dataOf(png)]))
          expect(dataOf(other)).not.toBe(dataOf(png))
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
