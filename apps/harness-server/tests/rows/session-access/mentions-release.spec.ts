// @module-tag slow
// Starts the release tree and sends words that point at things: what the model is told, and what is refused.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { userMessageId } from '@omne-harness/session-protocol'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import { cliOk } from '../../support/planned-model.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'

type Send = Parameters<ReleaseTree['clients']['session']['send-input']>[0]
type Mention = NonNullable<Send['mentions']>[number]
type Place = Readonly<{ workspace: string; instance: string }>

let base = ''
const at = (...parts: string[]) => join(base, ...parts)
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'mentions-release-')))
  for (const [directory, file, text] of [
    ['shop', 'a.md', '一\n二\n'],
    ['other', 'b.md', '别处的\n'],
  ] as const) {
    mkdirSync(at(directory))
    writeFileSync(at(directory, file), text)
  }
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const mention = (
  { workspace, instance }: Place,
  path: string,
  over: Partial<Mention> = {},
): Mention => ({
  source: 'workspace',
  identity: JSON.stringify(['workspace', workspace, instance, path]),
  version: null,
  shown: path,
  by: 'interface',
  at: null,
  drafted: false,
  ...over,
})

it(
  'what is looked at is told to the model and never holds the words back; what a person points at that is not there does',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const asked: Asked[] = []
    const answer = toolCallsThenText(() => [])
    const script: typeof answer = async request => {
      asked.push(request.asked)
      return answer(request)
    }
    const exitCode = await onReleaseTree({ script }, async tree => {
      const register = async (name: string) =>
        (await cliOk(tree, ['workspace', 'register', at(name)])).body as Place
      const [shop, other] = [await register('shop'), await register('other')]
      const { body } = await cliOk(tree, [
        'create-session',
        '--definition',
        'general-purpose',
        '--workspace',
        shop.workspace,
        '--instance',
        shop.instance,
      ])
      const session = String(body['session'])
      const tenant = tenantOf(savedTenant(tree.home))
      const send = async (input: string, words: string, mentions: readonly Mention[]) =>
        tree.clients.session['send-input']({
          tenant,
          session: sessionRef(session),
          acceptId: `accept-${input}`,
          inputId: input,
          message: treeOf({
            id: await userMessageId(input),
            role: 'user',
            blocks: [
              { kind: 'text', id: 'b1', visibility: { toHuman: true, toModel: true }, text: words },
            ],
          }),
          mentions,
        } as unknown as Send)
      const told = (words: string) =>
        pollUntil(
          `the model to be asked ${words}`,
          async () => asked.findLast(each => each.mentions(words))?.transcript ?? '',
          text => text !== '',
        )

      expect(await send('in-1', 'SEEN-WORDS', [mention(shop, 'a.md', { drafted: true })])).toEqual({
        outcome: 'succeeded',
        body: { recovered: false },
      })
      const seen = await told('SEEN-WORDS')
      expect(seen).toContain(
        `在看  工作区 shop，a.md，完整路径 ${at('shop', 'a.md')}。人有没存的改动，读到的是存着的那一版。`,
      )
      expect(seen).not.toContain('一\n二')
      const kept = (await historyOf(tree, session)).find(({ kind }) => kind === 'message.user')
      expect(JSON.stringify(kept?.payload)).toMatch(/"mentions".*sha256:/u)

      expect(
        await send('in-2', 'OTHER-WORDS', [mention(other, 'b.md'), mention(shop, 'gone.md')]),
      ).toMatchObject({ outcome: 'succeeded' })
      expect(await told('OTHER-WORDS')).not.toContain('b.md')

      const words = '看 @b.md'
      const pointed = { by: 'person', shown: '@b.md', at: { from: 2, to: 7 } } as const
      expect(await send('in-3', words, [mention(other, 'b.md', pointed)])).toEqual({
        outcome: 'invalid',
        body: {
          field: 'value.message',
          reason: 'what is pointed at cannot be taken: 0: gone',
          refused: { code: 'mention-refused', mention: 0, why: 'gone' },
        },
      })
      expect(await send('in-4', 'LAST-WORDS', [])).toMatchObject({ outcome: 'succeeded' })
      expect(await told('LAST-WORDS')).not.toContain(words)
    })
    expect(exitCode).toBe(0)
  },
)
