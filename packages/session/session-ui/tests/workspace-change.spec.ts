import { describe, expect, it } from 'vitest'
import { conversationItems } from '../src/model/conversation.ts'
import { EMPTY_CONTENT } from '../src/model/content.ts'
import { movedBy, workspaceChangeWords } from '../src/model/workspace-change.ts'

const named = (...names: readonly string[]) => names.map(name => ({ name }))
const PERSON = { who: 'person', session: 'this' }
const change = (rest: Readonly<Record<string, unknown>>) =>
  ({
    attached: [],
    attachedBefore: [],
    by: PERSON,
    duringRun: false,
    ...rest,
  }) as never

describe('what the transcript says where the workspaces of a session changed', () => {
  it.each([
    ['another workspace', { attached: named('docs-site') }, '从这里起在 docs-site 里干'],
    [
      'a DRB of several, the main one first',
      { attached: named('shop', 'docs-site', 'api'), drb: { drb: 'drb_1' } },
      '从这里起在 shop 里干，还挂着 docs-site、api',
    ],
    ['working without one', {}, '从这里起不选工作区，不限目录'],
    [
      'the last one taken away',
      { emptied: true, attachedBefore: named('docs-site') },
      '拿掉了 docs-site，从这里起没有工作区，读写都不许',
    ],
    [
      'one taken away whose name was not written down',
      { emptied: true, attachedBefore: [{ workspace: 'wsp_1', name: 'wsp_1' }] },
      '工作区都拿掉了，从这里起没有工作区，读写都不许',
    ],
    ['a DRB with no workspace', { drb: { drb: 'drb_1' } }, '从这里起用一份没有工作区的 DRB'],
    [
      'while a turn runs',
      { attached: named('shop'), duringRun: true },
      '从这里起在 shop 里干，从下一步起',
    ],
    [
      'by the agent',
      { attached: named('shop'), by: { who: 'agent', session: 'this' } },
      'agent 从这里起在 shop 里干',
    ],
    [
      'in another session',
      { attached: named('shop'), by: { who: 'person', session: 'another' } },
      '在另一个会话里，从这里起在 shop 里干',
    ],
  ])('%s', (_name, payload, words) => {
    expect(workspaceChangeWords(change(payload))).toBe(words)
  })

  const at = (name: string, more: object = {}) => ({
    workspace: `wsp_${name}`,
    instance: `wsi_${name}`,
    name,
    writable: true,
    ...more,
  })
  const [shop, docs, api] = [at('shop'), at('docs'), at('api')]
  const read = { writable: false }
  it.each([
    ['one more', [shop], [shop, docs], '挂上了 docs，能读能写'],
    ['one more only to read', [shop], [shop, at('docs', read)], '挂上了 docs，只读'],
    ['one taken away', [shop, docs], [shop], '拿掉了 docs'],
    ['the main one taken away', [shop, docs], [docs], '拿掉了 shop，从这里起以 docs 为主'],
    ['another made main', [shop, docs, api], [api, shop, docs], '从这里起以 api 为主'],
    ['another in place of the main one', [shop, docs], [api, docs], '从这里起在 api 里干'],
    ['another in place of the only one', [shop], [docs], '从这里起在 docs 里干'],
    ['one marked', [shop, docs], [shop, at('docs', read)], 'docs 从这里起只读'],
    ['one let be written', [at('shop', read)], [shop], 'shop 从这里起能写'],
    [
      'several at once',
      [shop, docs],
      [shop, api, at('admin', read)],
      '拿掉了 docs；挂上了 api，能读能写；挂上了 admin，只读',
    ],
    ['all of it elsewhere', [shop], [docs, api], '从这里起在 docs 里干，还挂着 api'],
    [
      'a directory of the same workspace',
      [shop],
      [shop, at('shop', { subdirectory: 'web', name: 'web' })],
      '挂上了 web，能读能写',
    ],
    [
      'one whose name was not written down',
      [shop],
      [shop, at('docs', { name: 'wsp_docs' })],
      '挂上了 一个没记下名字的工作区，能读能写',
    ],
  ])('%s', (_name, attachedBefore, attached, words) => {
    expect(workspaceChangeWords(change({ attachedBefore, attached }))).toBe(words)
    const agent = { who: 'agent', session: 'this' }
    expect(
      workspaceChangeWords(change({ attachedBefore, attached, by: agent, duringRun: true })),
    ).toBe(`agent ${words}，从下一步起`)
  })

  it('a mark let go of where nothing else changed says so', () => {
    const frees = [{ mark: 'm1', allows: null }]
    expect(workspaceChangeWords(change({ attachedBefore: [shop], attached: [shop], frees }))).toBe(
      '放开了 1 处只读',
    )
    const nothing = { attachedBefore: [], attached: [], emptied: true, frees }
    expect(workspaceChangeWords(change(nothing))).toBe('放开了 1 处只读')
  })

  it('is no move when it writes down the workspace the session worked in, or when what it had is not known', () => {
    const at = (workspace: string, instance: string) => [{ workspace, instance, name: workspace }]
    const now = change({ attached: at('w', 'i'), attachedBefore: at('w', 'i') })
    expect(movedBy(now, now)).toBe(false)
    const elsewhere = change({ attached: at('w', 'i'), attachedBefore: at('w', 'other') })
    expect(movedBy(elsewhere, elsewhere)).toBe(true)
    const unknown = change({ attached: at('w', 'i'), attachedBefore: undefined })
    expect(movedBy(unknown, unknown)).toBe(false)
  })

  it('stands as a line of its own in the transcript; an entry from before it said which is left out', () => {
    const entry = (entryId: string, payload: unknown) => ({
      entryId,
      revision: entryId,
      kind: 'session.workspace-changed',
      payload: payload as never,
    })
    const entries = [
      entry('1', { workspace: null }),
      entry('2', change({ attached: named('shop') })),
    ]
    expect(conversationItems({ ...EMPTY_CONTENT, entries }, false)).toEqual([
      { kind: 'marker', key: '2', label: '从这里起在 shop 里干', failedRun: null },
    ])
  })
})
