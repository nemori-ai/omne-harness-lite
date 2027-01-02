// @module-tag slow
// What an upstream job makes after the call that asked for it waits no more comes into the session, media and
// all: past the deadline of its call (MD-89), once, across a restart; and after a person stopped the call.
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  textsOf,
  toolCallReferences,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { noisePng } from '../media-access/support.ts'
import { turnOnFor } from './support.ts'

/** Eight 8-bit samples of silence at 8 kHz. */
const WAV = Uint8Array.from(
  Buffer.concat([
    Buffer.from('RIFF,\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0', 'latin1'),
    Buffer.from([0x40, 0x1f, 0, 0, 0x40, 0x1f, 0, 0, 1, 0, 8, 0]),
    Buffer.from('data\x08\0\0\0', 'latin1'),
    Buffer.alloc(8, 128),
  ]),
)

// Queues whose records state no deadline of their own, so the one of the deployment holds.
const MEDIA = [
  {
    kind: 'image',
    model: 'fal-ai/flux/schnell',
    mediaType: 'image/png',
    bytes: noisePng(8, 6),
    parameters: { prompt: 'a red bicycle' },
    result: (url: string) => ({ images: [{ url, content_type: 'image/png' }] }),
  },
  // The release has a converter for voices: this one is not prepared when it comes.
  {
    kind: 'voice',
    model: 'fal-ai/kokoro/american-english',
    mediaType: 'audio/wav',
    bytes: WAV,
    parameters: { prompt: 'the kettle is on' },
    result: (url: string) => ({ audio: { url, content_type: 'audio/wav' } }),
  },
] as const
type Medium = (typeof MEDIA)[number]
const DEADLINE_MS = 2_000

const json = (body: unknown, status = 200): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

/** The queue of one job, running until the test says it finished; it is past taking it back. */
function queue({ model, mediaType, bytes, result }: Medium) {
  let submissions = 0
  let asked = 0
  let finished = false
  const script: GatewayScript = request => {
    const at = (path: string) => `${request.origin}/late-job/${path}`
    switch (request.path) {
      case `/api/v1/chat/completions/${model}`:
        submissions += 1
        return json({
          status: 'IN_QUEUE',
          request_id: 'job-late-1',
          response_url: at('result'),
          status_url: at('status'),
          cancel_url: at('cancel'),
        })
      case '/late-job/status':
        asked += 1
        return finished ? json({ status: 'COMPLETED' }) : json({ status: 'IN_PROGRESS' }, 202)
      case '/late-job/cancel':
        return json({ status: 'ALREADY_COMPLETED' }, 400)
      case '/late-job/result':
        return json(result(at('product')))
      case '/late-job/product':
        return {
          status: 200,
          contentType: mediaType,
          body: Buffer.from(bytes) as unknown as string,
        }
      default:
        return plannedFollowing(request)
    }
  }
  return {
    script,
    submissions: () => submissions,
    asked: () => asked,
    finish: () => void (finished = true),
  }
}

const options = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
  unacknowledgedResults: 8,
}

async function asking(tree: ReleaseTree, { model, parameters }: Medium): Promise<string> {
  const created = await tree.cli([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  expect(created.status, created.stderr).toBe(0)
  const { session } = (JSON.parse(created.stdout) as { body: { session: string } }).body
  await turnOnFor(tree, tenantOf(savedTenant(tree.home)), 'fal', model)
  const params = { model, parameters }
  const call = {
    tool: 'Models',
    arguments: { command: 'generate', params, intent: 'make it' },
  }
  const sent = await tree.cli(['send-input', '--session', session, '--text', plan([call])])
  expect(sent.status, sent.stderr).toBe(0)
  return session
}

const remindersOf = async (tree: ReleaseTree, session: string, words: string) =>
  (await historyOf(tree, session)).filter(
    entry =>
      entry.kind === 'message.system_reminder' && textsOf(entry).some(text => text.includes(words)),
  )

/** Waits for the reminder, and says why at once where the session turned it away. */
async function comes(tree: ReleaseTree, session: string, words: string) {
  const turnedAway = () =>
    tree.records.map(record => JSON.stringify(record)).filter(line => line.includes('result push:'))
  const from = turnedAway().length
  const seen = await pollUntil(
    `"${words}" to come into the session`,
    async () => ({
      reminders: await remindersOf(tree, session, words),
      turnedAway: turnedAway()
        .slice(from)
        .filter(line => line.includes('stays unknown after its redeliveries')),
    }),
    ({ reminders, turnedAway }) => reminders.length + turnedAway.length > 0,
  )
  expect(seen.turnedAway, 'the session turned away what the upstream made').toEqual([])
  return seen.reminders
}

const mediaIn = (entries: Awaited<ReturnType<typeof remindersOf>>) =>
  entries.flatMap(entry =>
    (
      entry.payload as { message: { blocks: { kind: string; ref?: { mediaType: string } }[] } }
    ).message.blocks.flatMap(({ kind, ref }) =>
      ref === undefined ? [] : [{ kind, mediaType: ref.mediaType }],
    ),
  )

describe.each(MEDIA)('a generation of $kind that outlives the wait for it', medium => {
  const made = [{ kind: medium.kind, mediaType: medium.mediaType }]

  it(
    'finished after the deadline of its call, comes once, across a restart, and the call stays failed',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const upstream = queue(medium)
      let session = ''
      const late = 'the upstream finished it afterwards'
      const failed = 'Models generate has no result yet'
      await onReleaseTreeRuns(
        {
          ...options,
          script: upstream.script,
          generationDeadlineMs: DEADLINE_MS,
          beforeRun: async run => (run === 1 ? upstream.finish() : undefined),
        },
        [
          async tree => {
            session = await asking(tree, medium)
            await comes(tree, session, failed)
            expect(await remindersOf(tree, session, late)).toEqual([])
          },
          async tree => {
            expect(mediaIn(await comes(tree, session, late))).toEqual(made)
            expect(await remindersOf(tree, session, failed)).toHaveLength(1)
          },
          async tree => {
            expect(await remindersOf(tree, session, late)).toHaveLength(1)
          },
        ],
      )
      expect(upstream.submissions()).toBe(1)
    },
  )

  it(
    'finished after a person stopped its call, comes with what it made',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const upstream = queue(medium)
      await onReleaseTreeRuns({ ...options, script: upstream.script }, [
        async tree => {
          const session = await asking(tree, medium)
          await pollUntil('the job to be followed', upstream.asked, asked => asked > 0)
          const [call] = toolCallReferences(tree.storageRoot, 'Models')
          const stopped = await tree.cli([
            'calls',
            'stop',
            '--session',
            session,
            '--call',
            String(call),
          ])
          expect(stopped.status, stopped.stderr).toBe(0)
          const before = upstream.asked()
          await pollUntil(
            'the job to be asked after again',
            upstream.asked,
            asked => asked > before + 1,
          )
          upstream.finish()
          const words = 'ended after its call stopped waiting for it'
          expect(mediaIn(await comes(tree, session, words))).toEqual(made)
        },
      ])
      expect(upstream.submissions()).toBe(1)
    },
  )
})
