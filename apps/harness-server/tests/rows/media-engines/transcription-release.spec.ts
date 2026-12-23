// @module-tag slow
// A recording becomes words on the release tree: the converter asks one generation call of Model, the upstream gets the
// recording's own bytes with the deployment's key, and the cost is the session's when a session asks.
import { describe, expect, it } from 'vitest'
import type { TenantId } from '@omne-harness/legal-identity'
import { createVideoTranscribeEngine } from '@omne-harness/media-engine-transcribe'
import type { ContentReference } from '@omne-harness/media-contract'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { transcriptionPortsOf } from '../../../src/rows/media-engine-transcribe/index.ts'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { mediaClientOf } from '../media-access/support.ts'
import { uploaded } from '../media-intake/support.ts'

type Asked = { model: string; input_audio: { data: string; format: string }; language?: string }
const LONG = '一段很长的会议录音。'.repeat(20_000)

/** A sound the custody takes: eight-bit mono samples, all of them the given one. */
function wav(sample: number, samples = 400): Uint8Array {
  const bytes = Buffer.alloc(44 + samples, sample)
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
  return Uint8Array.from(bytes)
}
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

/** The words of each recording by its samples; one it does not know is refused. */
function upstream(words: Readonly<Record<number, string>>) {
  const asked: Asked[] = []
  const chat = toolCallsThenText(() => [])
  const script: GatewayScript = request => {
    const body = JSON.parse(request.rawBody) as Partial<Asked>
    if (body.input_audio === undefined) return chat(request)
    asked.push(body as Asked)
    const text = words[Buffer.from(body.input_audio.data, 'base64')[44] ?? -1]
    const contentType = 'application/json'
    if (text === undefined)
      return { status: 400, contentType, body: '{"error":{"message":"cannot decode audio"}}' }
    const usage = { seconds: 12.5, cost: 0.0000416 }
    return { status: 200, contentType, body: JSON.stringify({ text, usage }) }
  }
  return { asked, script }
}

async function transcriptions(tree: ReleaseTree, session?: string): Promise<any[]> {
  const since = new Date(Date.now() - 3_600_000).toISOString()
  const before = new Date(Date.now() + 60_000).toISOString()
  const range = ['--since', since, '--before', before]
  const records: any[] = []
  let after: string | null = null
  do {
    const page = await tree.cli([
      'list-usage-records',
      ...range,
      ...(session === undefined ? [] : ['--session', session]),
      ...(after === null ? [] : ['--after', after]),
    ])
    expect(page.status, page.stderr).toBe(0)
    const { body } = JSON.parse(page.stdout) as { body: { entries: any[]; next: string | null } }
    records.push(...body.entries)
    after = body.next
  } while (after !== null)
  return records.filter(each => each.consumer.purpose === 'transcribe')
}

async function workOf(tree: ReleaseTree, tenant: TenantId, session: string) {
  const issued = await toolRuntimeHolder(tree.scope)
    .workPrincipals()
    ?.forSession({ actor: 'coordinator', tenant, session: session as never })
  if (issued === undefined || !('ok' in issued)) throw new Error(JSON.stringify(issued))
  return issued.ok
}

describe('speech into words on the release tree (#2584)', () => {
  it(
    'is a call of Model that costs the one who asks: a person before sending, or a session',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const { asked, script } = upstream({
        1: ' 今天下午三点开会。 ',
        2: LONG,
        3: '',
        4: 'from a video',
      })
      const exitCode = await onReleaseTree({ script }, async tree => {
        const session = await settledSession(tree, 'hello')
        const media = tree.scope.get(mediaKey)
        if (media === undefined) throw new Error('no media')
        const { client, tenant: wire } = mediaClientOf(tree.port, tree.home)
        const { tenant } = tree.registrar()
        const recording = async (sample: number) =>
          (await uploaded(
            client,
            wire,
            `sound-${String(sample)}`,
            wav(sample),
            'audio/wav',
          )) as ContentReference

        const own = await client['prepare-media']({ tenant: wire, ref: await recording(1) })
        expect(own).toMatchObject({
          outcome: 'succeeded',
          body: {
            preprocess: {
              kind: 'done',
              representation: { outcome: 'converted', text: '今天下午三点开会。' },
            },
          },
        })
        expect(asked).toEqual([
          { model: 'qwen/qwen3-asr-0.6b', input_audio: { data: base64(wav(1)), format: 'wav' } },
        ])

        const principal = await workOf(tree, tenant, session)
        const ensured = async (sample: number) =>
          media.representations.ensure({
            access: { tenant, principal },
            ref: await recording(sample),
            signal: new AbortController().signal,
          })
        const long = await ensured(2)
        if (
          !('ok' in long) ||
          long.ok.kind !== 'done' ||
          long.ok.representation.outcome !== 'converted'
        )
          throw new Error(JSON.stringify(long))
        const { text } = long.ok.representation
        if (typeof text === 'string') throw new Error('words this many are kept as a medium')
        expect(text.bytes).toBe(String(Buffer.byteLength(LONG)))
        expect(await ensured(3)).toMatchObject({
          ok: { kind: 'done', representation: { outcome: 'inconvertible' } },
        })
        expect(await ensured(9)).toEqual({ ok: { kind: 'failed', reason: 'engine-error' } })

        const engine = createVideoTranscribeEngine(
          transcriptionPortsOf(tree.scope, () => ({ principal, session })),
          async () => ({
            kind: 'sound',
            wav: wav(4, 600_000),
          }),
        )
        const video = { reference: null as never, mediaType: 'video/mp4', bytes: 1 }
        expect(
          await engine.convert({
            access: { tenant, principal },
            media: { ...video, open: async function* () {} },
            parameters: { language: 'en' },
            signal: new AbortController().signal,
          }),
        ).toEqual({ kind: 'converted', text: 'from a video', derived: [] })
        expect(asked.at(-1)).toEqual({
          model: 'qwen/qwen3-asr-0.6b',
          input_audio: { data: base64(wav(4, 600_000)), format: 'wav' },
          language: 'en',
        })

        const ofSession = await transcriptions(tree, session)
        expect(ofSession.map(each => each.outcome).toSorted()).toEqual([
          'completed',
          'completed',
          'completed',
          'failed',
        ])
        for (const each of ofSession)
          expect(each.consumer).toMatchObject({
            owner: '@omne-harness/media-engine-transcribe',
            work: session,
          })
        expect(JSON.stringify(ofSession)).toContain('0.0000416')
        expect(await transcriptions(tree)).toHaveLength(5)
      })
      expect(exitCode).toBe(0)
    },
  )
})
