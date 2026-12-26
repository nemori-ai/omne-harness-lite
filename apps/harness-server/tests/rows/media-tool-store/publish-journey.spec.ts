// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { judgeContentBlock, type ReferenceContentBlock } from '@omne-harness/content-block'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { bodyOf, runOmne } from '../../r9/support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  textsOf,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { lastSpelledAt } from '../../support/tools-flow.ts'
import { savedClients, sessionRef } from '../../support/protocol-clients.ts'
import { referenceText } from '@omne-harness/media-protocol'
import { userMessageId } from '@omne-harness/session-protocol'
import { digestOf, mediaClientOf } from '../media-access/support.ts'
import { treeOf } from '../media-intake/support.ts'

type Tree = Readonly<
  | { kind: 'null' }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'string'; value: string }
  | { kind: 'number'; lexeme: string }
  | { kind: 'array'; items: readonly Tree[] }
  | { kind: 'object'; entries: readonly { key: string; value: Tree }[] }
>
const toPlain = (tree: Tree): unknown =>
  tree.kind === 'object'
    ? Object.fromEntries(tree.entries.map(entry => [entry.key, toPlain(entry.value)]))
    : tree.kind === 'array'
      ? tree.items.map(toPlain)
      : tree.kind === 'number'
        ? Number(tree.lexeme)
        : tree.kind === 'null'
          ? null
          : tree.value

function publishedBlocks(value: unknown): ReferenceContentBlock[] {
  if (Array.isArray(value)) return value.flatMap(publishedBlocks)
  if (typeof value !== 'object' || value === null) return []
  const judged = judgeContentBlock(value)
  const own = 'ok' in judged && judged.ok.kind === 'file' && 'ref' in judged.ok ? [judged.ok] : []
  return [...own, ...Object.values(value).flatMap(publishedBlocks)]
}
function model(): GatewayScript {
  const tools = toolCallsByRequest(({ said }) => {
    const lastUser = lastSpelledAt(said, /PUBLISH /u)
    if (said.slice(lastUser + 1).some(each => each.from === 'tool')) return []
    const path = /PUBLISH (report\.(?:md|html)|clip\.mp4)/u.exec(said[lastUser]?.text ?? '')?.[1]
    return path === undefined
      ? []
      : [
          {
            id: `publish_${lastUser}`,
            tool: 'Files',
            arguments: JSON.stringify({
              command: 'publish',
              intent: 'Deliver the requested report',
              params: { path },
            }),
          },
        ]
  })
  return request => {
    const { model, said } = request.asked
    const lastUser = lastSpelledAt(said, /PUBLISH /u)
    const result = said.slice(lastUser + 1).findLast(each => each.from === 'tool')
    if (result === undefined) return tools(request)
    const { text } = result
    const link = /\[[^\]]+\]\(#omne-file\/[^)]+\)/u.exec(text)?.[0]
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        {
          model,
          choices: [{ delta: { content: link ?? `Publication failed: ${text}` } }],
        },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
      ]),
    }
  }
}
async function otherTenant(tree: ReleaseTree) {
  const home = join(dirname(tree.home), 'other-publisher-reader')
  for (const command of ['register', 'login']) {
    const result = await runOmne({
      args: [command, '--login-identifier', 'other-publisher-reader'],
      home,
      server: `http://127.0.0.1:${tree.port}`,
      cwd: dirname(tree.home),
      credential: 'local-publish-test-only',
    })
    expect(result.status, result.stderr).toBe(0)
  }
  return mediaClientOf(tree.port, home)
}
it(
  'publishes MD and HTML through a production Session and retains only tenant-readable immutable versions',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const exit = await onReleaseTree(
      { script: model(), permission: 'bypass-permissions' },
      async tree => {
        const { client, tenant } = mediaClientOf(tree.port, tree.home)
        const other = await otherTenant(tree)
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const directory = join(dirname(tree.storageRoot), 'workspace')
        mkdirSync(directory, { recursive: true })
        const words = (text: string) => new TextEncoder().encode(text)
        const clip = new Uint8Array([0, 0, 0, 0x18, ...words('ftypisom'), 0, 0, 2, 0])
        const reports = [
          ['report.md', words('# Immutable report\nVersion one.\n'), 'text/markdown'],
          [
            'report.html',
            words('<!doctype html><h1>Immutable report</h1><p>Version one.</p>'),
            'text/html',
          ],
          ['clip.mp4', new Uint8Array([...clip, ...words('isomiso2avc1mp41')]), 'video/mp4'],
        ] as const
        for (const [index, [name, bytes, mediaType]] of reports.entries()) {
          writeFileSync(join(directory, name), bytes)
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            `PUBLISH ${name}`,
          ])
          expect(sent.status, sent.stderr).toBe(0)
          const entries = await pollUntil(
            `published ${name}`,
            () => historyOf(tree, session),
            history => history.filter(entry => entry.kind === 'run.terminal').length >= index + 1,
          )
          const blocks = entries
            .filter(entry => entry.kind === 'message.tool')
            .flatMap(entry => publishedBlocks(entry.payload))
          const file = blocks.find(block => block.name === name)
          expect(file, JSON.stringify(entries)).toBeDefined()
          if (file === undefined) throw new Error('missing published file')
          expect(file.visibility).toEqual({ toHuman: true, toModel: false })
          expect(file.ref.digest).toBe(digestOf(bytes))
          expect(file.ref.mediaType).toBe(mediaType)
          const href = `#omne-file/${encodeURIComponent(file.ref.digest)}/${name}`
          const assistant = entries
            .filter(entry => entry.kind === 'message.assistant')
            .flatMap(entry => textsOf(entry.payload))
            .join('\n')
          expect(assistant).toContain(`[${name}](${href})`)
          const description = await client['describe-media']({ tenant, ref: file.ref })
          expect(description).toMatchObject({ outcome: 'succeeded', body: { state: 'held' } })
          writeFileSync(join(directory, name), 'Changed after publication')
          const fetched = await client['read-media-page']({
            tenant,
            ref: file.ref,
            offset: 0,
            limit: 65536,
          })
          expect(fetched.outcome).toBe('succeeded')
          if (fetched.outcome !== 'succeeded') throw new Error(JSON.stringify(fetched))
          expect(fetched.body.part).toEqual(bytes)
          const foreign = await other.client['read-media-page']({
            tenant: other.tenant,
            ref: file.ref,
            offset: 0,
            limit: 65536,
          })
          expect(foreign).toEqual({ outcome: 'not-found', body: { reason: 'reference' } })
          expect((await other.client['describe-media']({ tenant, ref: file.ref })).outcome).toBe(
            'denied',
          )
          const forged = await client['read-media-page']({
            tenant,
            ref: { ...file.ref, digest: `sha256:${'0'.repeat(64)}` },
            offset: 0,
            limit: 65536,
          })
          expect(forged).toEqual({ outcome: 'not-found', body: { reason: 'reference' } })
        }
        const sessions = savedClients(tree.port, tree.home).session
        const listed = await sessions['list-delivered-files']({
          tenant,
          session: sessionRef(session),
        })
        expect(listed.outcome, JSON.stringify(listed)).toBe('succeeded')
        if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
        const named = listed.body.files.map(file => {
          const content = toPlain(file.content) as { name: string; ref: { bytes: string } }
          return [content.name, content.ref.bytes, file.block.length > 0, file.message.length > 0]
        })
        expect(named).toEqual(
          reports.map(([name, bytes]) => [name, String(bytes.length), true, true]),
        )
        const strange = savedClients(tree.port, join(dirname(tree.home), 'other-publisher-reader'))
        expect(
          (await strange.session['list-delivered-files']({ tenant, session: sessionRef(session) }))
            .outcome,
        ).toBe('denied')

        const pointing = (name: string, over: object = {}) => ({
          source: 'media.delivered',
          identity: referenceText(refs.get(name)!),
          version: null,
          shown: `@${name}`,
          by: 'person',
          at: null,
          drafted: false,
          ...over,
        })
        const refs = new Map(
          listed.body.files.map(({ content }) => {
            const { name, ref } = toPlain(content) as {
              name: string
              ref: Parameters<typeof referenceText>[0]
            }
            return [name, ref] as const
          }),
        )
        const asked = { tenant, opening: 'o', recent: [], used: [] }
        const found = await sessions['search-mentions']({
          ...asked,
          session: sessionRef(session),
          words: 'report',
        })
        if (found.outcome !== 'succeeded') throw new Error(JSON.stringify(found))
        const delivered = found.body.sources.find(({ source }) => source === 'media.delivered')
        if (delivered?.answer.kind !== 'found') throw new Error(JSON.stringify(found.body))
        expect(delivered.answer.things).toMatchObject([
          { name: 'report.html', identity: pointing('report.html').identity, match: 'name-start' },
          { name: 'report.md', identity: pointing('report.md').identity, match: 'name-start' },
        ])

        const send = async (to: string, input: string, mention: object) =>
          sessions['send-input']({
            tenant,
            session: sessionRef(to),
            acceptId: `accept-${input}`,
            inputId: input,
            message: treeOf({
              id: await userMessageId(input),
              role: 'user',
              blocks: [
                {
                  kind: 'text',
                  id: 'b1',
                  visibility: { toHuman: true, toModel: true },
                  text: `about ${input}`,
                },
              ],
            }),
            mentions: [mention],
          } as unknown as Parameters<(typeof sessions)['send-input']>[0])
        expect(await send(session, 'point-1', pointing('report.md'))).toMatchObject({
          outcome: 'succeeded',
        })
        const said = JSON.stringify(
          (await historyOf(tree, session)).findLast(({ kind }) => kind === 'message.user')?.payload,
        )
        expect(said).toContain('这次对话交付的文件')
        expect(said).not.toContain('Version one.')

        const second = await tree.cli(['create-session', '--definition', 'coding'])
        const beside = String(bodyOf(second)['session'])
        const never = pointing('report.md', {
          identity: JSON.stringify({
            storage: 'local',
            key: 'never',
            mediaType: 'text/markdown',
            bytes: '1',
            digest: `sha256:${'0'.repeat(64)}`,
          }),
        })
        const refused = await send(session, 'point-2', never)
        expect(refused).toMatchObject({
          outcome: 'invalid',
          body: { refused: { code: 'mention-refused', mention: 0, why: 'gone' } },
        })
        expect(await send(beside, 'point-3', pointing('report.md'))).toEqual(refused)
        const theirs = savedClients(tree.port, join(dirname(tree.home), 'other-publisher-reader'))
        const strangers = await theirs.session['search-mentions']({
          ...asked,
          session: sessionRef(session),
          words: 'report',
        })
        expect(strangers.outcome).toBe('denied')
      },
    )
    expect(exit).toBe(0)
  },
)
