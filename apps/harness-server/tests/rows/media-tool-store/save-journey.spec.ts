// @module-tag slow
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { judgeContentBlock, type ReferenceContentBlock } from '@omne-harness/content-block'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { bodyOf } from '../../r9/support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  textsOf,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import { lastSpelledAt } from '../../support/tools-flow.ts'

const stringsOf = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(stringsOf)
      : typeof value === 'object' && value !== null
        ? Object.values(value).flatMap(stringsOf)
        : []
function publishedBlocks(value: unknown): ReferenceContentBlock[] {
  if (Array.isArray(value)) return value.flatMap(publishedBlocks)
  if (typeof value !== 'object' || value === null) return []
  const judged = judgeContentBlock(value)
  const own = 'ok' in judged && judged.ok.kind === 'file' && 'ref' in judged.ok ? [judged.ok] : []
  return [...own, ...Object.values(value).flatMap(publishedBlocks)]
}
// The model does what the last user message spells: PUBLISH <path>, or SAVE <reference as JSON> TO <path>.
function callOf(said: string, turn: number) {
  const published = /PUBLISH (\S+)/u.exec(said)?.[1]
  if (published !== undefined)
    return { command: 'publish', intent: 'Deliver the file', params: { path: published } }
  const saved = /SAVE (\{.*\}) TO (\S+)/u.exec(said)
  if (saved === null) return null
  const params = { path: saved[2], ref: JSON.parse(saved[1]!), mode: 'create', parents: true }
  return { command: 'save', intent: `Save the reference, turn ${turn}`, params }
}
function model(): GatewayScript {
  const tools = toolCallsByRequest(body => {
    const request = JSON.parse(body) as { messages: { role: string; content: unknown }[] }
    const lastUser = lastSpelledAt(request.messages, /PUBLISH |SAVE /u)
    if (request.messages.slice(lastUser + 1).some(message => message.role === 'tool')) return []
    const call = callOf(stringsOf(request.messages[lastUser]?.content).join(' '), lastUser)
    return call === null
      ? []
      : [{ id: `files_${lastUser}`, tool: 'Files', arguments: JSON.stringify(call) }]
  })
  return request => {
    const body = JSON.parse(request.body) as {
      model: string
      messages: { role: string; content: unknown }[]
    }
    const lastUser = lastSpelledAt(body.messages, /PUBLISH |SAVE /u)
    if (!body.messages.slice(lastUser + 1).some(message => message.role === 'tool'))
      return tools(request)
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { model: body.model, choices: [{ delta: { content: 'done' } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
      ]),
    }
  }
}

it(
  'saves the original bytes of a reference this tenant keeps to a new file, and refuses a reference whose digest is not the kept one',
  { tags: ['slow'], timeout: 480_000 },
  async () => {
    const exit = await onReleaseTree(
      { script: model(), permission: 'bypass-permissions' },
      async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const directory = join(dirname(tree.storageRoot), 'workspace')
        mkdirSync(directory, { recursive: true })
        const bytes = new Uint8Array([0, 255, 13, 10, 137, 80, 78, 71, 1, 2, 3])
        writeFileSync(join(directory, 'original.bin'), bytes)
        let turns = 0
        const say = async (text: string) => {
          const sent = await tree.cli(['send-input', '--session', session, '--text', text])
          expect(sent.status, sent.stderr).toBe(0)
          turns += 1
          const entries = await pollUntil(
            `turn ${turns}`,
            () => historyOf(tree, session),
            history => history.filter(entry => entry.kind === 'run.terminal').length >= turns,
          )
          return entries.filter(entry => entry.kind === 'message.tool')
        }
        const published = (await say('PUBLISH original.bin')).flatMap(entry =>
          publishedBlocks(entry.payload),
        )
        const ref = published.find(block => block.name === 'original.bin')?.ref
        expect(ref, JSON.stringify(published)).toBeDefined()
        if (ref === undefined) throw new Error('nothing was published')

        const saved = await say(`SAVE ${JSON.stringify(ref)} TO copies/kept.bin`)
        const receipt = saved.flatMap(entry => textsOf(entry.payload)).at(-1) ?? ''
        expect(receipt).toContain('done')
        expect(receipt).toContain(`bytes=${bytes.byteLength}`)
        expect(new Uint8Array(readFileSync(join(directory, 'copies/kept.bin')))).toEqual(bytes)

        const other = { ...ref, digest: `sha256:${'0'.repeat(64)}` }
        const refused = await say(`SAVE ${JSON.stringify(other)} TO copies/other.bin`)
        const refusal = refused.flatMap(entry => textsOf(entry.payload)).at(-1) ?? ''
        expect(refusal).toContain('rejected')
        expect(refusal).toContain('the reference is not a medium of this tenant')
        expect(existsSync(join(directory, 'copies/other.bin'))).toBe(false)
      },
    )
    expect(exit).toBe(0)
  },
)
