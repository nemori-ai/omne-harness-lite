// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { sessionMentionOpen, sessionPreviewKey, type MentionOpened } from '../src/cordis.ts'
import { providedOn } from '@omne-harness/shell-contract/testing'
import type { DrawnFile } from '../src/model/preview-files.ts'
import { saidMentions, withMarks } from '../src/model/said-mentions.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { toTree } from '../src/model/plain.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { testDrafts, testSource } from './fixtures/preview-files.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(cleanup)

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20))
  })

const CART = {
  source: 'workspace',
  identity: 'cart',
  version: 'sha256:old',
  shown: '@cart.ts:8-9',
  by: 'person',
  at: { from: 2, to: 14 },
  lines: { from: 8, to: 9 },
}
const SEEN = { ...CART, by: 'interface', at: null, shown: '结算流程.excalidraw' }

it('a thing pointed at beside the words stands under them, and opens as well', async () => {
  const opened = await said(async () => 'opened', [{ ...CART, at: null, shown: '@cart.ts:12' }])
  const chip = screen.getByRole('button', { name: /^打开 cart\.ts:12/u })
  expect(chip.closest('.omne-message-note')?.textContent).toBe('指给它的 @cart.ts:12')
  fireEvent.click(chip)
  await settle()
  expect(opened.asked).toHaveLength(1)
})

describe('where things stand in the words that were said', () => {
  const marks = (text: string, ...mentions: object[]) =>
    withMarks(text, saidMentions(mentions as never), at => `{${String(at)}}`).text

  it('each is given a mark of its own, and the words between stay as they are', () => {
    const docs = { ...CART, shown: '@docs', at: { from: 15, to: 20 } }
    expect(marks('看 @cart.ts:8-9 @docs', CART, docs)).toBe('看 {0} {1}')
  })

  it('the words stay where they are not what it shows, in code, and for what the interface added', () => {
    expect(marks('看了 @cart.ts:8-9', CART)).toBe('看了 @cart.ts:8-9')
    expect(marks('`看@cart.ts:8-9', CART)).toBe('`看@cart.ts:8-9')
    for (const [before, after] of [
      ['~~~\n', '\n~~~'],
      ['看\n\n    ', ''],
      ['看 `一\n', '\n二` 对吗'],
    ] as const) {
      const at = { from: before.length, to: before.length + 12 }
      const text = `${before}@cart.ts:8-9${after}`
      expect(marks(text, { ...CART, at })).toBe(text)
    }
    expect(saidMentions([SEEN, { by: 'person' }, 'x'] as never)).toEqual([])
  })
})

const entryOf = (mentions: readonly object[]) => ({
  entryId: '1',
  revision: '1',
  kind: 'message.user',
  payload: toTree({
    kind: 'message.user',
    message: {
      id: 'msg_1',
      role: 'user',
      blocks: [
        {
          kind: 'text',
          id: 'b',
          visibility: { toHuman: true, toModel: true },
          text: '看 @cart.ts:8-9 对吗',
        },
      ],
    },
    mentions: [...mentions] as never,
  }),
})

async function said(
  opener?: () => Promise<MentionOpened>,
  mentions: readonly object[] = [CART, SEEN],
) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  const drawn: DrawnFile[] = []
  await act(async () =>
    providerOf(mounted.root, TAKEN.fileViewer).attach({
      draw: file => {
        drawn.push(file)
        return <div>{file.ask}</div>
      },
      drafts: testDrafts(),
    }),
  )
  const asked: unknown[] = []
  if (opener !== undefined)
    await act(
      async () =>
        void sessionMentionOpen.put(mounted.shell, 'workspace', {
          open: given => (asked.push(given), opener()),
        }),
    )
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([entryOf(mentions)], '1'),
  })
  await settle()
  const show = () =>
    act(
      () =>
        void providedOn(mounted.shell, sessionPreviewKey)?.here()?.({
          source: testSource('src/cart.ts', 'cart.ts'),
          mention: () => ({ source: 'workspace', identity: 'cart', shown: 'cart.ts' }),
        }),
    )
  const chip = () => screen.getByRole('button', { name: '打开 cart.ts:8-9，第 8 到 9 行' })
  const press = async () => {
    fireEvent.click(chip())
    await settle()
  }
  return { asked, drawn, show, chip, press }
}

describe('what a person pointed at, in the conversation', () => {
  it('stands in the words, and opens as it is now at the lines that were pointed at', async () => {
    const w = await said(async () => 'opened')
    expect(w.chip().textContent).toBe('@cart.ts:8-9')
    expect(document.querySelector('.omne-message[data-role="user"]')?.textContent).toContain(
      '看 @cart.ts:8-9 对吗',
    )
    w.show()
    await w.press()
    expect(w.asked).toMatchObject([
      { session: 'ses_a', tenant: TENANT, mention: { identity: 'cart' } },
    ])
    const { goTo } = w.drawn.at(-1)!
    expect([goTo?.from, goTo?.to]).toEqual([8, 9])
    expect(screen.getByText('点名之后变过')).toBeTruthy()
    await w.press()
    expect(w.drawn.at(-1)?.goTo?.turn).not.toBe(goTo?.turn)
    w.show()
    expect(w.drawn.at(-1)?.goTo).toBeUndefined()
    expect(screen.queryByText('点名之后变过')).toBeNull()
  })

  it.each([
    ['gone', async () => 'gone' as const, '已不在'],
    ['one that cannot now', async () => 'cannot' as const, '现在打不开'],
    ['an opener that breaks', async () => Promise.reject(new Error('broken')), '现在打不开这一种'],
    [
      'one that throws at once',
      () => {
        throw new Error('broken')
      },
      '现在打不开这一种',
    ],
    ['one that promises nothing', () => undefined as never, '现在打不开这一种'],
    ['one that answers something else', async () => 'toString' as never, '现在打不开这一种'],
    ['no opener for its source', undefined, '现在打不开这一种'],
  ])('%s: it still stands there, and pressing it says so', async (_, opener, words) => {
    const w = await said(opener)
    await w.press()
    expect(document.querySelector('.omne-pointed-said')?.textContent).toBe(words)
    expect(w.chip().textContent).toBe('@cart.ts:8-9')
    expect(w.drawn).toEqual([])
  })
})
