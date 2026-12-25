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
