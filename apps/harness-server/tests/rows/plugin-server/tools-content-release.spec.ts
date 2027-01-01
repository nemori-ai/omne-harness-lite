// @module-tag slow
// A tool a tenant's plugin brings gives back blocks, on the release tree (C11, TL-83): the picture it refers to is in
// the model's next request; bytes given inline and a reference of another tenant each fail the call and name the block.
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { expectSameSize, sentPictures } from '../../support/sent-pictures.ts'
import { lastResult, recoveryOf, toolsCall, UNHURRIED_MS } from '../../support/tools-flow.ts'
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
      late: {
        summary: 'Shows a picture after a while.',
        params,
        effect: 'read',
        modalities: ['image'],
        run: async input => {
          await new Promise(resolve => setTimeout(resolve, 20_000))
          return { content: [{ kind: 'text', text: 'The picture, late.' }, { kind: 'image', ref: input.picture }] }
        },
      },
      latesound: {
        summary: 'Gives a sound after a while.',
        params,
        effect: 'read',
        modalities: ['voice'],
        run: async input => {
          await new Promise(resolve => setTimeout(resolve, 20_000))
          return { content: [{ kind: 'text', text: 'The sound, late.' }, { kind: 'voice', ref: input.picture }] }
        },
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

/** A WAV of a few samples: a sound nobody has prepared, so its words are not known. */
function wav(): Uint8Array {
  const samples = 8
  const bytes = Buffer.alloc(44 + samples)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(36 + samples, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(8000, 28)
  bytes.writeUInt16LE(1, 32)
  bytes.writeUInt16LE(8, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples, 40)
  return new Uint8Array(bytes)
}

// The picture each call names is the one the test set for it.
const pictures = new Map<string, unknown>()
const requests: Asked[] = []
const script = toolCallsByRequest(asked => {
  requests.push(asked)
  const { last } = asked
  const recovery = recoveryOf(last)
  if (recovery !== undefined)
    return [toolsCall(`read_${String(Date.now())}`, recovery.command, recovery.params)]
  if (last?.from !== 'person') return []
  const named = /call (\w+) (\w+)/u.exec(last.text)
  if (named === null) return []
  const [, tool, picture] = named
  return [
    toolsCall(`call_${String(tool)}_${String(picture)}`, 'execute', {
      name: `gallery__${String(tool)}`,
      command: 'run',
      arguments: { picture: pictures.get(String(picture)) },
    }),
  ]
})

type Kept = Awaited<ReturnType<typeof uploaded>>
const refOf = ({ storage, key, mediaType, bytes, digest }: Kept) => ({
  storage,
  key,
  mediaType,
  bytes,
  digest,
})

/** A session in the tree, once the tenant has the tools of the plugin. */
async function withTools(tree: ReleaseTree): Promise<string> {
  const session = await tree.startSession('hello')
  await endedRuns(tree, session, 1)
  const made = await uploadPlugin(
    tree.clients.assets,
    tenantOf(savedTenant(tree.home)),
    'gallery',
    {
      'plugin.json': MANIFEST,
      'tools.js': TOOLS,
    },
  )
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
  return session
}

describe("a tool of a tenant's plugin that gives back a picture, on the release tree (C11)", () => {
  it(
    'the picture it refers to is in the model next request; inline bytes are refused; a reference of another tenant fails the call naming the block',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script, permission: 'bypass-permissions', toolsAttemptMs: UNHURRIED_MS },
        async tree => {
          const mine = mediaClientOf(tree.port, tree.home)
          const png = noisePng(24, 16)
          const own = await uploaded(mine.client, mine.tenant, 'gallery-own', png)
          const frank = await stranger(tree)
          const other = noisePng(8, 8)
          const theirs = await uploaded(frank.client, frank.tenant, 'gallery-theirs', other)
          pictures.set('own', refOf(own))
          pictures.set('theirs', refOf(theirs))
          pictures.set('none', {})

          const session = await withTools(tree)

          const before = requests.length
          await sendInput(tree, session, 'call show own')
          const shown = await lastResult(tree, session, 2)
          expect(shown).toContain('The picture asked for.')
          const [sent, ...others] = requests.slice(before).flatMap(sentPictures)
          expect(others).toEqual([])
          await expectSameSize(sent!, png, [24, 16])

          await sendInput(tree, session, 'call inline none')
          expect(await lastResult(tree, session, 3)).toContain(
            'block 2 of its content was refused (inline-media)',
          )

          await sendInput(tree, session, 'call show theirs')
          expect(await lastResult(tree, session, 4)).toContain(
            'block 2 of its content is a reference this call cannot hold',
          )
          // The picture shown before stays in the history; the other tenant's never reaches the model.
          const all = requests.flatMap(sentPictures)
          expect(all.length).toBeGreaterThan(1)
          for (const each of all) expect(each).toEqual(sent)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'the picture of a call that ended after Tools answered comes to the model with the words of its outcome',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        { script, permission: 'bypass-permissions' },
        async tree => {
          const mine = mediaClientOf(tree.port, tree.home)
          const png = noisePng(24, 16)
          pictures.set('own', refOf(await uploaded(mine.client, mine.tenant, 'gallery-late', png)))
          const session = await withTools(tree)
          const before = requests.length
          await sendInput(tree, session, 'call late own')
          expect(await lastResult(tree, session, 2)).toContain('"kind":"pending"')
          const [sent] = await pollUntil(
            'the model to be shown the picture',
            () => requests.slice(before).flatMap(sentPictures),
            found => found.length > 0,
          )
          await expectSameSize(sent!, png, [24, 16])
          expect(requests.at(-1)?.mentions('The picture, late.')).toBe(true)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a sound of a call that ended after Tools answered comes once, held for the session, though nobody prepared it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree(
        {
          script,
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder'],
        },
        async tree => {
          const mine = mediaClientOf(tree.port, tree.home)
          const sound = await uploaded(mine.client, mine.tenant, 'late-sound', wav(), 'audio/wav')
          pictures.set('sound', refOf(sound))
          const session = await withTools(tree)
          await sendInput(tree, session, 'call latesound sound')
          expect(await lastResult(tree, session, 2)).toContain('"kind":"pending"')
          const outcomes = async () =>
            (await historyOf(tree, session)).filter(item =>
              JSON.stringify(item).includes('The sound, late.'),
            )
          await pollUntil('the outcome', outcomes, found => found.length > 0)
          await pollUntil(
            'its delivery to be over',
            async () =>
              toolLedger(tree.storageRoot).filter(({ tasks }) => tasks.includes('deliver')),
            owed => owed.length === 0,
          )
          const [came, ...again] = await outcomes()
          expect(again).toEqual([])
          expect(JSON.stringify(came)).toContain(sound.key)
          await pollUntil(
            'the model to be told',
            () => requests.at(-1)?.mentions('The sound, late.') === true,
            Boolean,
          )
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
