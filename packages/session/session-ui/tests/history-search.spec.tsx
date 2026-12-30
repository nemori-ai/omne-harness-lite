// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { parseInstant } from '@omne-harness/utc-instant'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntryFocus, rowFor } from '../src/model/entry-focus.ts'
import {
  HistorySearchStore,
  REWORD_REST_MS,
  contentOf,
  groupsOf,
  incompleteText,
  indexText,
  refusalText,
  sameAsk,
  type SearchAsk,
  type SearchHit,
} from '../src/model/history-search.ts'
import { TitleSearchStore, titleWordsOf } from '../src/model/title-search.ts'
import { HistorySearchPage } from '../src/view/history-search.tsx'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  assistantEntry,
  listed,
  listPage,
  page,
  toolResultEntry,
  userEntry,
} from './fixtures/frames.ts'
import { iconButton } from './fixtures/icon-button.ts'
import { stubInView } from './fixtures/in-view.ts'
import { mountModule } from './fixtures/shell.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const WORDS: SearchAsk = {
  text: '受理',
  mode: 'words',
  caseSensitive: false,
  onlyMine: false,
  workspace: null,
}
/** What the sessions of these cases are called; of another one the server says nothing. */
const NAMES: Readonly<Record<string, object>> = {
  ses_a: { title: '甲', archived: false },
  ses_b: { title: '乙', archived: true },
}
const hit = (position: string, over: Partial<SearchHit> = {}): SearchHit =>
  ({
    session: 'ses_a',
    segment: 1,
    position,
    kind: 'message.user',
    at: null,
    snippet: { before: '关于', match: '受理', after: '的设计' },
    ...NAMES[over.session ?? 'ses_a'],
    ...over,
  }) as SearchHit
const found = (hits: readonly SearchHit[], over: object = {}) => ({
  outcome: 'succeeded' as const,
  body: { hits, next: null, complete: true, incomplete: null, ...over },
})

/** The page's one text field: its name is its placeholder, which changes with the way of asking. */
const box = () => screen.getByRole<HTMLInputElement>('textbox')

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

type TitledRow = ReturnType<typeof listed>
/** Answers every search by title with these sessions, or refuses it. */
function titlesWith(open: readonly TitledRow[] = [], archived: readonly TitledRow[] = []) {
  const answer = (sessions: readonly TitledRow[]) =>
    vi.fn(async (_body: Record<string, unknown>) => ({
      outcome: 'succeeded' as const,
      body: { sessions, next: null, completeness: 'complete' as const },
    }))
  const [list, gone] = [answer(open), answer(archived)]
  const client = { 'list-sessions': list, 'list-archived-sessions': gone }
  return { titles: new TitleSearchStore(client as never), list, gone }
}
const quiet = () => ({ titles: titlesWith().titles, onOpenSession: () => {} })

function storeWith(answers: readonly unknown[]) {
  const search = vi.fn(async (_body: Record<string, unknown>) => {
    const answer = answers[search.mock.calls.length - 1]
    if (answer === 'throw') throw new Error('not sent')
    return answer
  })
  const reword = async () => ({ outcome: 'succeeded' as const, body: { words: [] } })
  const client = { 'search-history': search, 'reword-search': reword }
  return { store: new HistorySearchStore(client as never), search }
}

const CLOSEST_ASK: SearchAsk = { ...WORDS, text: '要留邮箱吗', mode: 'closest' }
const ENGLISH = hit('3', { snippet: { before: 'the ', match: 'opt-in', after: ' form' } })

/** A store whose other words are told by hand. */
function rewording(answers: readonly unknown[]) {
  const search = vi.fn(
    async (_body: Record<string, unknown>) => answers[search.mock.calls.length - 1],
  )
  const told: PromiseWithResolvers<unknown>[] = []
  const reword = vi.fn((_body: Record<string, unknown>) => {
    const one = Promise.withResolvers<unknown>()
    told.push(one)
    return one.promise
  })
  const client = { 'search-history': search, 'reword-search': reword }
  return { store: new HistorySearchStore(client as never), search, reword, told }
}
const words = (...given: string[]) => ({ outcome: 'succeeded' as const, body: { words: given } })
const rest = () => vi.advanceTimersByTimeAsync(REWORD_REST_MS)

describe('the first hits, read by a model', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const offered = (...hits: SearchHit[]) => found(hits, { reread: 'offered' })
  const searchedWith = async (last: unknown) => {
    const first = [offered(hit('9')), offered(ENGLISH, hit('9'))]
    const { store, search, told } = rewording([...first, last])
    const seen: unknown[] = []
    store.subscribe(TENANT, () => {
      const view = store.read(TENANT)
      if (view.kind === 'listed') seen.push([view.reread, view.hits.map(one => one.position)])
    })
    const searched = store.search(TENANT, CLOSEST_ASK)
    await rest()
    told[0]!.resolve(words('opt-in'))
    await searched
    return { store, search, seen }
  }

  it('are asked for once the other words are through, while what was found stands', async () => {
    const { search, seen } = await searchedWith(found([hit('9'), ENGLISH], { reread: 'done' }))
    expect(seen.slice(-3)).toEqual([
      [null, ['3', '9']],
      ['asked', ['3', '9']],
      ['done', ['9', '3']],
    ])
    expect(search.mock.calls.map(([body]) => body['reread'])).toEqual([undefined, undefined, true])
    expect(search.mock.calls[2]![0]).toMatchObject({ closest: true, elsewhere: ['opt-in'] })
  })

  it.each([
    ['the model gives no order', found([ENGLISH, hit('9')], { reread: 'failed' })],
    ['the search is refused', { outcome: 'limited', body: {} }],
  ])('stay as they were found when %s', async (_label, last) => {
    const { store } = await searchedWith(last)
    expect(store.read(TENANT)).toMatchObject({
      kind: 'listed',
      hits: [ENGLISH, hit('9')],
      reread: 'failed',
    })
  })

  it('are read of the own words where no others come, and of nothing once a newer ask is made', async () => {
    const none = rewording([offered(hit('9')), found([hit('9')], { reread: 'done' })])
    const searched = none.store.search(TENANT, CLOSEST_ASK)
    await rest()
    none.told[0]!.resolve(words())
    await searched
    expect(none.store.read(TENANT)).toMatchObject({ reread: 'done', reworded: [] })
    const newer = rewording([offered(hit('9')), found([hit('8')])])
    const first = newer.store.search(TENANT, CLOSEST_ASK)
    await rest()
    await newer.store.search(TENANT, { ...WORDS, text: '受理' })
    newer.told[0]!.resolve(words())
    await first
    expect(newer.search).toHaveBeenCalledTimes(2)
  })
})

describe('looking once more with other words', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('shows what the own words found first, then the same with the words a model gave, and says which', async () => {
    const { store, search, reword, told } = rewording([
      found([hit('9')]),
      found([ENGLISH, hit('9')]),
    ])
    const searched = store.search(TENANT, CLOSEST_ASK)
    await vi.advanceTimersByTimeAsync(0)
    expect(store.read(TENANT)).toMatchObject({
      kind: 'listed',
      hits: [hit('9')],
      reworded: 'asked',
    })
    expect(reword).not.toHaveBeenCalled()
    await rest()
    expect(reword).toHaveBeenCalledExactlyOnceWith({
      tenant: readTenantText(TENANT),
      text: '要留邮箱吗',
    })
    const said = ['The form asks for an email.']
    told[0]!.resolve({ outcome: 'succeeded', body: { words: ['opt-in', 'email'], said } })
    await searched
    expect(search.mock.calls[0]![0]).not.toHaveProperty('elsewhere')
    expect(search.mock.calls[0]![0]).not.toHaveProperty('said')
    expect(search.mock.calls[1]![0]).toMatchObject({
      closest: true,
      elsewhere: ['opt-in email'],
      said,
    })
    expect(store.read(TENANT)).toMatchObject({
      hits: [ENGLISH, hit('9')],
      reworded: ['opt-in', 'email'],
    })
  })

  it('asks no model while the typing goes on, nor twice for the same words', async () => {
    const all = found([hit('9')])
    const { store, search, reword, told } = rewording([all, all, all, all])
    void store.search(TENANT, { ...CLOSEST_ASK, text: '要留' })
    await vi.advanceTimersByTimeAsync(REWORD_REST_MS - 1)
    const searched = store.search(TENANT, CLOSEST_ASK)
    await rest()
    expect(reword).toHaveBeenCalledOnce()
    told[0]!.resolve(words('email'))
    await searched
    await store.search(TENANT, { ...CLOSEST_ASK, onlyMine: true })
    expect(reword).toHaveBeenCalledOnce()
    expect(search).toHaveBeenCalledTimes(4)
    expect(search.mock.calls[3]![0]).toMatchObject({
      elsewhere: ['email'],
      kinds: ['message.user'],
    })
  })

  it('does not put words that come late to a newer ask', async () => {
    const { store, search, told } = rewording([found([hit('9')]), found([hit('8')])])
    const first = store.search(TENANT, CLOSEST_ASK)
    await rest()
    await store.search(TENANT, { ...WORDS, text: '受理' })
    told[0]!.resolve(words('email'))
    await first
    expect(search).toHaveBeenCalledTimes(2)
    expect(store.read(TENANT)).toMatchObject({ hits: [hit('8')], reworded: null })
  })

  it.each([
    ['no words', words(), null],
    ['no answer', { outcome: 'basis-unavailable' }, 'failed'],
  ])('keeps what the own words found when there are %s', async (_label, answer, reworded) => {
    const { store, search, told } = rewording([found([hit('9')])])
    const searched = store.search(TENANT, CLOSEST_ASK)
    await rest()
    told[0]!.resolve(answer)
    await searched
    expect(search).toHaveBeenCalledOnce()
    expect(store.read(TENANT)).toMatchObject({ kind: 'listed', hits: [hit('9')], reworded })
  })

  it('asks for none beside a list of every match, or a search that was refused', async () => {
    const { store, reword } = rewording([found([]), { outcome: 'denied' }])
    await store.search(TENANT, WORDS)
    const refused = store.search(TENANT, CLOSEST_ASK)
    await rest()
    await refused
    expect(reword).not.toHaveBeenCalled()
  })

  it('says on the page that it looks once more, then with which words, or that it could not', async () => {
    const { store, told } = rewording([found([]), found([ENGLISH]), found([])])
    render(<HistorySearchPage store={store} tenant={TENANT} onOpen={() => {}} {...quiet()} />)
    await act(async () => {
      void store.search(TENANT, CLOSEST_ASK)
      await rest()
    })
    expect(screen.getByText('正在换几种说法再找……')).toBeTruthy()
    expect(screen.queryByText(/没有匹配/u)).toBeNull()
    await act(async () => {
      told[0]!.resolve(words('opt-in', 'email'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.queryByText('正在换几种说法再找……')).toBeNull()
    fireEvent.click(screen.getByText('也用别的说法找了（2 个）'))
    expect(screen.getByText('opt-in、email')).toBeTruthy()
    await act(async () => {
      void store.search(TENANT, { ...CLOSEST_ASK, text: '另一句' })
      await rest()
      told[1]!.resolve({ outcome: 'basis-unavailable' })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('这次没能换别的说法找，只按原话找了。')).toBeTruthy()
    expect(screen.getByText('没有匹配「另一句」的记录。')).toBeTruthy()
  })
})

describe('what a search asks for', () => {
  it('takes words apart at spaces and a pattern as it is; nothing to ask is nothing', () => {
    expect(contentOf({ ...WORDS, text: ' 受理  预算 ' })).toEqual({
      kind: 'literals',
      all: ['受理', '预算'],
      caseSensitive: false,
    })
    expect(contentOf({ ...WORDS, text: 'a b', mode: 'regex', caseSensitive: true })).toEqual({
      kind: 'regex',
      pattern: 'a b',
      caseSensitive: true,
    })
    expect(contentOf({ ...WORDS, text: ' 触发线  是几成 ', mode: 'closest' })).toEqual({
      kind: 'literals',
      all: ['触发线  是几成'],
      caseSensitive: false,
    })
    expect(contentOf({ ...WORDS, text: '   ' })).toBeNull()
    expect(contentOf({ ...WORDS, text: '   ', mode: 'closest' })).toBeNull()
    expect(contentOf({ ...WORDS, text: '', mode: 'regex' })).toBeNull()
  })

  it('shows no titles found for words that are no longer asked for', async () => {
    const given = Promise.withResolvers<unknown>()
    const { titles, list } = titlesWith()
    list.mockReturnValue(given.promise as never)
    const searched = titles.search(TENANT, WORDS)
    await titles.search(TENANT, { ...WORDS, text: '' })
    given.resolve({ outcome: 'succeeded', body: { sessions: [listed('ses_t', '受理设计')] } })
    await searched
    expect(titles.read(TENANT)).toEqual({ kind: 'none' })
  })

  it('tells whether two asks are for the same thing, and which words are looked for in titles', () => {
    expect(sameAsk(WORDS, { ...WORDS, text: ' 受理 ' })).toBe(true)
    for (const other of [
      { text: '受理 a' },
      { mode: 'regex' as const },
      { mode: 'closest' as const },
      { caseSensitive: true },
      { onlyMine: true },
      { workspace: 'wsp_1' },
    ])
      expect(sameAsk(WORDS, { ...WORDS, ...other }), JSON.stringify(other)).toBe(false)
    expect(titleWordsOf({ ...WORDS, text: ' a \n b ' })).toBe('a b')
    expect(titleWordsOf({ ...WORDS, text: ' ' })).toBeNull()
    expect(titleWordsOf({ ...WORDS, mode: 'regex' })).toBeNull()
    expect(titleWordsOf({ ...WORDS, onlyMine: true })).toBeNull()
    expect(titleWordsOf({ ...WORDS, text: '字'.repeat(200) })).not.toBeNull()
    expect(titleWordsOf({ ...WORDS, text: '字'.repeat(201) })).toBeNull()
  })

  it('reading on adds to the groups and moves none', () => {
    const first = [hit('9'), hit('8', { session: 'ses_b' })]
    const names = (hits: readonly SearchHit[]) => groupsOf(hits).map(group => group.session)
    expect(names(first)).toEqual(['ses_a', 'ses_b'])
    const more = [...first, hit('7', { session: 'ses_c' }), hit('6', { session: 'ses_b' })]
    expect(names(more)).toEqual(['ses_a', 'ses_b', 'ses_c'])
    expect(groupsOf(more)[1]!.hits).toHaveLength(2)
  })

  it('says in words why a page is not through, and why a search was refused', () => {
    expect(incompleteText({ reason: 'budget', behind: 0, progress: null })).toBe(
      '还没搜完：这次搜索到了上限。',
    )
    expect(incompleteText({ reason: 'tail-budget', behind: 3, progress: null })).toBe(
      '还没搜完：最新的一段还没读完，还有 3 个会话没读完。',
    )
    const progress = { indexed: 4, total: 16 }
    expect(incompleteText({ reason: 'rebuilding', behind: 12, progress })).toBe(
      '还没搜完：索引正在建，还有 12 个会话没读完。',
    )
    expect(indexText({ reason: 'rebuilding', behind: 12, progress })).toBe('索引建到 4/16')
    expect(indexText({ reason: 'budget', behind: 0, progress: null })).toBeNull()
    const invalid = (field: string, reason: string) =>
      ({ outcome: 'invalid', body: { field, reason } }) as never
    expect(refusalText(invalid('query', 'pattern-invalid'))).toBe('这条正则写得不对。')
    expect(refusalText(invalid('query', 'something-new'))).toBe('这次搜索没有被接受：something-new')
    expect(refusalText(invalid('cursor', 'the index was rebuilt'))).toBe(
      '索引换了一份，请重新搜一次。',
    )
    expect(refusalText({ outcome: 'limited', body: {} } as never)).toBe(
      '同时在跑的搜索太多了，稍后再试。',
    )
    expect(refusalText({ outcome: 'denied' } as never)).toBe('没有权限，或登录已失效。')
    expect(refusalText({ outcome: 'basis-unavailable' } as never)).toBe('历史暂时搜不了。')
    expect(refusalText({ outcome: 'unavailable' })).toBe('历史暂时搜不了。')
  })
})

describe('the store of a search', () => {
  it('a new search leaves the hits on screen until its answer replaces them', async () => {
    const { store } = storeWith([found([hit('7')]), found([hit('8')])])
    await store.search(TENANT, WORDS)
    const again = store.search(TENANT, { ...WORDS, text: '别的' })
    expect(store.read(TENANT)).toMatchObject({ kind: 'searching', hits: [hit('7')] })
    await again
    expect(store.read(TENANT)).toMatchObject({ kind: 'listed', hits: [hit('8')] })
  })

  it('asks Session and shows what it answered; "only mine" asks for the messages of the person', async () => {
    const { store, search } = storeWith([found([hit('7')]), found([])])
    const seen: string[] = []
    store.subscribe(TENANT, () => seen.push(store.read(TENANT).kind))
    await store.search(TENANT, WORDS)
    expect(seen).toEqual(['searching', 'listed'])
    expect(store.read(TENANT)).toMatchObject({ kind: 'listed', hits: [hit('7')], next: null })
    expect(search.mock.calls[0]![0]).toEqual({
      tenant: readTenantText(TENANT),
      content: { kind: 'literals', all: ['受理'], caseSensitive: false },
      cursor: null,
      modelReadable: 'only',
    })
    await store.search(TENANT, { ...WORDS, onlyMine: true })
    expect(search.mock.calls[1]![0]).toMatchObject({ kinds: ['message.user'] })
  })

  it('goes on from the cursor and adds to what it has; with no way on it asks nothing', async () => {
    const incomplete = { reason: 'budget', behind: 0, progress: null }
    const { store, search } = storeWith([
      found([hit('9')], { next: 'c-2', complete: false, incomplete }),
      found([hit('7')]),
    ])
    await store.search(TENANT, WORDS)
    expect(store.read(TENANT)).toMatchObject({ next: 'c-2', incomplete })
    await store.more(TENANT)
    expect(search.mock.calls[1]![0]).toMatchObject({ cursor: 'c-2', content: { all: ['受理'] } })
    expect(store.read(TENANT)).toMatchObject({
      kind: 'listed',
      hits: [hit('9'), hit('7')],
      next: null,
      incomplete: null,
    })
    await store.more(TENANT)
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('keeps the hits it has when a later page is refused, and says why', async () => {
    const { store } = storeWith([
      found([hit('9')], { next: 'c-2' }),
      { outcome: 'invalid', body: { field: 'cursor', reason: 'the index was rebuilt' } },
    ])
    await store.search(TENANT, WORDS)
    await store.more(TENANT)
    expect(store.read(TENANT)).toEqual({
      kind: 'refused',
      ask: WORDS,
      hits: [hit('9')],
      text: '索引换了一份，请重新搜一次。',
    })
  })

  it('shows the answer of the newest ask when an older one comes back later', async () => {
    const fake = createFakeClient()
    const store = new HistorySearchStore(fake.client)
    const first = store.search(TENANT, { ...WORDS, text: '旧' })
    const older = await fake.next('search-history')
    const passed = store.search(TENANT, { ...WORDS, text: '新的一' })
    const last = store.search(TENANT, { ...WORDS, text: '新' })
    // The one in between is never asked: only the last waits for the one under way.
    await passed
    older.answer(found([hit('1')]))
    await first
    expect(store.read(TENANT)).toMatchObject({ kind: 'searching', ask: { text: '新' }, hits: [] })
    const newer = await fake.next('search-history')
    expect(newer.body).toMatchObject({ content: { all: ['新'] } })
    newer.answer(found([hit('2')]))
    await last
    expect(store.read(TENANT)).toMatchObject({ ask: { text: '新' }, hits: [hit('2')] })
  })

  it('an empty box is the newest ask: nothing is asked, and an older answer that comes back later is not shown', async () => {
    const fake = createFakeClient()
    const store = new HistorySearchStore(fake.client)
    const first = store.search(TENANT, WORDS)
    const older = await fake.next('search-history')
    await store.search(TENANT, { ...WORDS, text: ' ' })
    expect(store.read(TENANT)).toEqual({ kind: 'idle' })
    older.answer(found([hit('1')]))
    await first
    expect(store.read(TENANT)).toEqual({ kind: 'idle' })
  })

  it('asks nothing for an empty box, and says so when the request could not be sent', async () => {
    const { store, search } = storeWith(['throw'])
    await store.search(TENANT, { ...WORDS, text: '  ' })
    expect(search).not.toHaveBeenCalled()
    expect(store.read(TENANT)).toEqual({ kind: 'idle' })
    await store.search(TENANT, WORDS)
    expect(store.read(TENANT)).toMatchObject({ kind: 'refused', text: '历史暂时搜不了。' })
    await store.search('not a tenant', WORDS)
    expect(store.read('not a tenant')).toMatchObject({ kind: 'refused' })
    expect(search).toHaveBeenCalledTimes(1)
  })
})

describe('the search page', () => {
  function shown(answers: readonly unknown[], byTitle = titlesWith()) {
    const { store, search } = storeWith(answers)
    const [onOpen, onOpenSession] = [vi.fn(), vi.fn()]
    render(
      <HistorySearchPage
        store={store}
        titles={byTitle.titles}
        tenant={TENANT}
        onOpen={onOpen}
        onOpenSession={onOpenSession}
        workspaceChoice={(chosen, choose) => (
          <button type="button" onClick={() => choose(chosen === null ? 'wsp_shop' : null)}>
            工作区
          </button>
        )}
      />,
    )
    const ask = async (text: string) => {
      fireEvent.change(box(), { target: { value: text } })
      fireEvent.submit(box().form!)
      await settle()
    }
    return { search, onOpen, onOpenSession, ask, box }
  }

  it('is a single-column page named 搜索 whose one column is the reading measure, with no button to search', () => {
    shown([])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('搜索')
    const page = screen.getByRole('heading', { level: 1 }).closest('.page-column')
    expect(page?.querySelector(':scope > .page-header')).not.toBeNull()
    const column = page?.querySelector(':scope > .omne-search-column')
    expect(column).not.toBeNull()
    expect(column?.contains(box())).toBe(true)
    expect(page?.querySelector('.page-header')?.contains(box())).toBe(false)
    expect(screen.queryByRole('button', { name: '搜' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^搜/u })).toBeNull()
  })

  it('tops the column with the directory search: the search glyph in the field, the clear button only with words', () => {
    const { box } = shown([])
    const search = box().closest('.list-reading-search') as HTMLElement
    expect(search).not.toBeNull()
    expect(search.parentElement?.className).toBe('omne-search-form')
    expect(search.querySelector(':scope > svg[data-icon="search"]')).not.toBeNull()
    expect(box().getAttribute('placeholder')).toBe('想找什么，几个词或一句话')
    expect(box().getAttribute('aria-label')).toBe('想找什么，几个词或一句话')
    expect(within(search).queryByRole('button', { name: '清除搜索' })).toBeNull()
    fireEvent.change(box(), { target: { value: '受理' } })
    iconButton(search, '清除搜索', 'close')
  })

  it('puts the three ways to look and then the switches on one quiet line under the field, 区分大小写 only where it counts (C7)', () => {
    const { box } = shown([])
    const line = document.querySelector('.omne-search-ways') as HTMLElement
    expect(box().closest('.list-reading-search')?.nextElementSibling).toBe(line)
    const modes = within(line).getByRole('group', { name: '怎样找' })
    const ways = within(modes).getAllByRole('button')
    expect(ways.map(way => way.textContent)).toEqual(['最相关', '最新', '正则'])
    expect(box().placeholder).toBe('想找什么，几个词或一句话')
    const mine = within(line).getByRole('checkbox', { name: '只看我说的' })
    expect(within(line).queryByRole('checkbox', { name: '区分大小写' })).toBeNull()
    fireEvent.click(ways[1]!)
    expect(box().placeholder).toBe('一个或几个词，都要有，用空格分开')
    const cased = within(line).getByRole('checkbox', { name: '区分大小写' })
    expect(line.firstElementChild).toBe(modes)
    expect(modes.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(mine.compareDocumentPosition(cased) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(line.contains(box())).toBe(false)
    expect(line.querySelector('details, [data-slot="collapsible"]')).toBeNull()
  })

  it('searches on Enter: the form has one text field and no submit button, so Enter submits it', async () => {
    const { search, box } = shown([found([])])
    const form = box().form!
    // HTML implicit submission: with no submit button, Enter submits a form that has exactly one such field.
    const blocking = [...form.querySelectorAll('input')].filter(input =>
      ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(input.type),
    )
    expect(blocking).toEqual([box()])
    expect(form.querySelectorAll('button[type="submit"], input[type="submit"]')).toHaveLength(0)
    expect(form.querySelectorAll('button:not([type])')).toHaveLength(0)
    fireEvent.change(box(), { target: { value: '受理' } })
    fireEvent.submit(form)
    await settle()
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('lists the hits newest first as the rows of a list: the snippet, then who said it and when, under the name of the session', async () => {
    const at = parseInstant(new Date(Date.now() - 3 * 60_000).toISOString())
    if (!at.ok) throw new Error('fixture instant')
    const tool = hit('5', { session: 'ses_unknown_session', kind: 'message.tool' })
    const { ask, onOpen } = shown([found([hit('9', { at: at.value }), tool])])
    await ask('受理')
    const rows = screen.getAllByRole('listitem').map(item => item.querySelector('button')!)
    expect(rows.every(row => row.classList.contains('list-reading-row'))).toBe(true)
    expect(rows.every(row => row.hasAttribute('data-glide-row'))).toBe(true)
    expect(rows.every(row => !row.hasAttribute('aria-current'))).toBe(true)
    expect(rows[0]!.closest('[data-glide-menu]')).not.toBeNull()
    const part = (name: string) =>
      rows.map(row => row.querySelector(`.list-reading-row-${name}`)?.textContent)
    expect(part('title')).toEqual(['关于受理的设计', '关于受理的设计'])
    expect(part('facts')).toEqual(['你说的 · 3 分钟前', '工具结果'])
    const names = screen.getAllByRole('heading', { level: 2 }).map(name => name.textContent)
    expect(names).toEqual(['甲', 'ses_unkn'])
    const snippet = rows[0]!.querySelector('.list-reading-row-title .omne-search-snippet')
    expect(snippet?.querySelector('mark')?.textContent).toBe('受理')
    expect(
      rows[0]!.querySelector('.list-reading-row-mark svg[data-icon="conversation"]'),
    ).not.toBeNull()
    fireEvent.click(rows[1]!)
    expect(onOpen).toHaveBeenCalledWith(tool)
  })

  it('asks for the fifty closest, marks every word they were found by, and says which stand nowhere (C7)', async () => {
    const near = hit('9', {
      snippet: {
        before: '把**',
        match: '触发线',
        after: '**改成',
        rest: [{ match: '四成', after: '，不是六成' }],
      },
    } as never)
    const { search, ask } = shown([
      found([near], { nowhere: ['cu13', '阈值'] }),
      found(Array.from({ length: 50 }, (_, at) => hit(String(at + 1)))),
      found([], { nowhere: ['没影的事'] }),
      found([]),
    ])
    await ask(' 触发线 四成 cu13 ')
    expect(search.mock.calls[0]![0]).toMatchObject({
      content: { kind: 'literals', all: ['触发线 四成 cu13'], caseSensitive: false },
      closest: true,
      limit: 50,
    })
    const snippet = document.querySelector('.omne-search-snippet')!
    expect(snippet.textContent).toBe('把触发线改成四成，不是六成')
    expect([...snippet.querySelectorAll('mark')].map(mark => mark.textContent)).toEqual([
      '触发线',
      '四成',
    ])
    const absent = screen.getByText('没有一条提到「cu13」「阈值」。')
    expect(absent.compareDocumentPosition(snippet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText(/只列最相关的/u)).toBeNull()
    await ask('受理')
    expect(screen.getByText('只列最相关的 50 条。要逐条看全，换成「最新」。')).toBeTruthy()
    await ask('没影的事')
    expect(await screen.findByText('没有匹配「没影的事」的记录。')).toBeTruthy()
    expect(screen.queryByText(/没有一条提到/u)).toBeNull()
    expect(screen.queryByText(/换成「最相关」/u)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '最新' }))
    await settle()
    expect(search.mock.calls[3]![0]).not.toHaveProperty('closest')
    expect(screen.getByText('换成「最相关」，不必每个词都对上。')).toBeTruthy()
  })

  it('looks for words once the typing rests, without Enter; not while an input method still holds them, and not a pattern (C7)', async () => {
    vi.useFakeTimers()
    try {
      const { search, box } = shown([found([]), found([]), found([])])
      const type = (value: string) => fireEvent.change(box(), { target: { value } })
      const rest = () => act(() => vi.advanceTimersByTimeAsync(200))
      type('受')
      await act(() => vi.advanceTimersByTimeAsync(100))
      type('受理')
      await act(() => vi.advanceTimersByTimeAsync(100))
      expect(search).not.toHaveBeenCalled()
      await rest()
      expect(search.mock.calls.map(([body]) => body['content'])).toEqual([
        { kind: 'literals', all: ['受理'], caseSensitive: false },
      ])
      // A space at the end asks for nothing else.
      type('受理 ')
      await rest()
      expect(search).toHaveBeenCalledTimes(1)
      fireEvent.compositionStart(box())
      type('受理 yu suan')
      await rest()
      expect(search).toHaveBeenCalledTimes(1)
      type('受理 预算')
      fireEvent.compositionEnd(box())
      await rest()
      expect(search).toHaveBeenCalledTimes(2)
      expect(search.mock.calls[1]![0]).toMatchObject({ content: { all: ['受理 预算'] } })
      fireEvent.click(screen.getByRole('button', { name: '正则' }))
      await rest()
      type('受理(')
      await rest()
      expect(search).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('puts what was found in one session together, the newest three first, and the others where they are when asked for', async () => {
    const mine = ['9', '7', '5', '4', '2'].map(position => hit(position))
    const other = [
      hit('8', { session: 'ses_b', kind: 'message.assistant', part: 'call' }),
      hit('6', { session: 'ses_b', kind: 'message.assistant', part: 'thinking' }),
      hit('3', { session: 'ses_b', kind: 'message.assistant', part: 'words' }),
    ]
    const { ask } = shown([found([mine[0]!, other[0]!, ...mine.slice(1), ...other.slice(1)])])
    await ask('受理')
    const groups = ['甲', '乙'].map(name => screen.getByRole('region', { name }))
    expect(
      groups[0]!.compareDocumentPosition(groups[1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const facts = [...groups[1]!.querySelectorAll('.list-reading-row-facts')]
    expect(facts.map(fact => fact.textContent)).toEqual(
      ['调用工具', '想的', '说的'].map((who, at) =>
        at === 2 ? expect.stringMatching(/ 说的$/u) : who,
      ),
    )
    expect(within(groups[1]!).queryByRole('button', { name: /还有/u })).toBeNull()
    const others = within(groups[0]!).getByRole('button', { name: '还有 2 处' })
    expect(others.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(others)
    expect(others.getAttribute('aria-expanded')).toBe('true')
    expect(groups[0]!.querySelectorAll('.list-reading-row')).toHaveLength(5)
  })

  it('puts the sessions whose title holds the words before what was said, open ones first, and opens them (C6, C7)', async () => {
    const byTitle = titlesWith([listed('ses_t', '受理设计')], [listed('ses_old', '旧的受理')])
    const { ask, search, onOpenSession } = shown([found([]), found([]), found([])], byTitle)
    await ask(' 受理  设计 ')
    const region = screen.getByRole('region', { name: '标题对上的会话' })
    const rows = within(region).getAllByRole('button')
    expect(rows.map(row => row.querySelector('.list-reading-row-title')?.textContent)).toEqual([
      '受理设计',
      '旧的受理',
    ])
    expect(rows[1]!.querySelector('.list-reading-row-facts')?.textContent).toContain('已归档')
    expect(document.querySelector('.empty-state')).toBeNull()
    fireEvent.click(rows[0]!)
    expect(onOpenSession).toHaveBeenCalledWith('ses_t')
    expect(byTitle.list.mock.calls[0]![0]).toMatchObject({
      titleContains: '受理 设计',
      conversations: true,
      limit: 5,
    })
    fireEvent.click(screen.getByRole('button', { name: '工作区' }))
    await settle()
    expect(search.mock.calls[1]![0]).toMatchObject({ workspace: 'wsp_shop' })
    expect(byTitle.gone.mock.calls[1]![0]).toMatchObject({ workspace: 'wsp_shop' })
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我说的' }))
    await settle()
    expect(byTitle.list).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('region', { name: '标题对上的会话' })).toBeNull()
  })

  it('says when titles cannot be searched, and how many sessions a search in one workspace left out', async () => {
    const byTitle = titlesWith()
    byTitle.gone.mockResolvedValue({ outcome: 'basis-unavailable' } as never)
    const { ask } = shown([found([hit('1')], { unplaced: 2 })], byTitle)
    await ask('受理')
    expect(screen.getByText('标题暂时搜不了。')).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText('有 2 段会话认不出在哪个工作区，没有搜。')).toBeTruthy()
  })

  it('names a hit of an archived session and says it is archived over what was found in it', async () => {
    const { ask } = shown([found([hit('4', { session: 'ses_b' })])])
    await ask('受理')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('乙 · 已归档')
    expect(document.querySelector('.list-reading-row-facts')?.textContent).toBe('你说的')
  })

  it('asks again at once when a switch or the way of asking changes with words in the field', async () => {
    const { ask, search } = shown([found([hit('1')]), found([]), found([]), found([])])
    fireEvent.click(screen.getByRole('button', { name: '最新' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '区分大小写' }))
    expect(search).toHaveBeenCalledTimes(0)
    await ask('向.葵')
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我说的' }))
    await settle()
    expect(search.mock.calls[1]![0]).toMatchObject({
      content: { kind: 'literals', all: ['向.葵'], caseSensitive: true },
      kinds: ['message.user'],
    })
    fireEvent.click(screen.getByRole('button', { name: '正则' }))
    await settle()
    expect(search.mock.calls[2]![0]).toMatchObject({
      content: { kind: 'regex', pattern: '向.葵' },
    })
    fireEvent.click(screen.getByRole('button', { name: '最相关' }))
    await settle()
    expect(search).toHaveBeenCalledTimes(4)
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(await screen.findByText('没有匹配「向.葵」的记录。')).toBeTruthy()
  })

  it('gives the field the focus each time the page comes up, with the words it holds selected', async () => {
    const { store } = storeWith([found([])])
    const { titles } = titlesWith()
    const page = (on: boolean) => (
      <HistorySearchPage
        titles={titles}
        onOpenSession={() => {}}
        store={store}
        tenant={TENANT}
        onOpen={() => {}}
        shown={on}
      />
    )
    const view = render(page(false))
    expect(document.activeElement).not.toBe(box())
    view.rerender(page(true))
    expect(document.activeElement).toBe(box())
    fireEvent.change(box(), { target: { value: '向日葵' } })
    box().blur()
    view.rerender(page(false))
    view.rerender(page(true))
    expect(document.activeElement).toBe(box())
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 3])
  })

  it('says it is searching, and when nothing matches says so in the list’s words, with 清除搜索', async () => {
    const fake = createFakeClient()
    const store = new HistorySearchStore(fake.client)
    render(<HistorySearchPage {...quiet()} store={store} tenant={TENANT} onOpen={() => {}} />)
    fireEvent.change(box(), { target: { value: ' 没有的词 ' } })
    fireEvent.submit(box().form!)
    const asked = await fake.next('search-history')
    await settle()
    expect(screen.getByRole('status').textContent).toBe('正在搜……')
    asked.answer(found([]))
    const reworded = await fake.next('reword-search')
    reworded.answer({ outcome: 'succeeded', body: { words: [] } } as never)
    await settle()
    expect(screen.queryByText('正在搜……')).toBeNull()
    const empty = document.querySelector('.omne-search-column .empty-state') as HTMLElement
    expect(empty.querySelector('.empty-state-title')?.textContent).toBe(
      '没有匹配「没有的词」的记录。',
    )
    expect(empty.querySelector('.empty-state-mark svg[data-icon="search"]')).not.toBeNull()
    expect(empty.querySelector('.empty-state-hint')).toBeNull()
    expect(screen.queryByText('没有找到。')).toBeNull()
    fireEvent.click(iconButton(empty, '清除搜索', 'close'))
    await settle()
    expect(box().value).toBe('')
    expect(document.querySelector('.empty-state')).toBeNull()
    expect(store.read(TENANT)).toEqual({ kind: 'idle' })
  })

  it('goes back to not searched when the field is cleared, and an answer still on its way is not shown', async () => {
    const fake = createFakeClient()
    const store = new HistorySearchStore(fake.client)
    render(<HistorySearchPage {...quiet()} store={store} tenant={TENANT} onOpen={() => {}} />)
    fireEvent.change(box(), { target: { value: '受理' } })
    fireEvent.submit(box().form!)
    const first = await fake.next('search-history')
    first.answer(found([hit('9')]))
    await settle()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    const search = box().closest('.list-reading-search') as HTMLElement
    fireEvent.click(iconButton(search, '清除搜索', 'close'))
    await settle()
    expect(box().value).toBe('')
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    fireEvent.change(box(), { target: { value: '预算' } })
    fireEvent.submit(box().form!)
    const second = await fake.next('search-history')
    fireEvent.change(box(), { target: { value: '' } })
    await settle()
    second.answer(found([hit('7')]))
    await settle()
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
    expect(store.read(TENANT)).toEqual({ kind: 'idle' })
  })

  it('never says nothing matches of a search that is not through: why first, the index in 详情, then 接着搜', async () => {
    const incomplete = { reason: 'rebuilding', behind: 2, progress: { indexed: 1, total: 3 } }
    const { ask, search } = shown([
      found([], { next: 'c-2', complete: false, incomplete }),
      found([hit('3')]),
    ])
    await ask('受理')
    expect(document.querySelector('.empty-state')).toBeNull()
    const end = document.querySelector('.omne-search-end') as HTMLElement
    expect(end.querySelector('.omne-search-note')?.textContent).toBe(
      '还没搜完：索引正在建，还有 2 个会话没读完。',
    )
    const detail = within(end).getByRole('button', { name: '详情' })
    expect(detail.getAttribute('aria-expanded')).toBe('false')
    expect(end.textContent).toContain('索引建到 1/3')
    const goOn = iconButton(end, '接着搜', 'retry')
    expect(goOn.previousElementSibling?.previousElementSibling?.className).toBe('omne-search-note')
    fireEvent.click(goOn)
    await settle()
    expect(search.mock.calls[1]![0]).toMatchObject({ cursor: 'c-2' })
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(document.querySelector('.omne-search-end')).toBeNull()
  })

  it('asks by pattern, for the person only and with case when the switches say so; reads on when through', async () => {
    const view = stubInView()
    const { ask, search } = shown([
      found([]),
      found([hit('1')], { next: 'c', complete: true }),
      found([hit('2')]),
    ])
    fireEvent.click(screen.getByRole('button', { name: '正则' }))
    expect(box().getAttribute('placeholder')).toBe('一条正则')
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我说的' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '区分大小写' }))
    await ask('a+b')
    expect(search.mock.calls[0]![0]).toMatchObject({
      content: { kind: 'regex', pattern: 'a+b', caseSensitive: true },
      kinds: ['message.user'],
    })
    await ask('a+b')
    expect(screen.queryByRole('button', { name: '更多' })).toBeNull()
    expect(screen.queryByRole('button', { name: '接着搜' })).toBeNull()
    act(() => view.enter())
    act(() => view.enter())
    await settle()
    expect(search).toHaveBeenCalledTimes(3)
    expect(search.mock.calls[2]![0]).toMatchObject({
      cursor: 'c',
      content: { kind: 'regex', pattern: 'a+b', caseSensitive: true },
    })
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(view.watched()).toEqual([])
    act(() => view.enter())
    await settle()
    expect(search).toHaveBeenCalledTimes(3)
  })

  it('reading on that is refused says so under the field, keeps what was found, and reads no more', async () => {
    const view = stubInView()
    const { ask, search } = shown([found([hit('1')], { next: 'c' }), { outcome: 'denied' }])
    await ask('受理')
    act(() => view.enter())
    await settle()
    expect(search).toHaveBeenCalledTimes(2)
    expect(screen.getByText(refusalText({ outcome: 'denied' } as never))).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /更多|接着搜|重试/u })).toBeNull()
    expect(view.watched()).toEqual([])
    act(() => view.enter())
    await settle()
    expect(search).toHaveBeenCalledTimes(2)
  })

  it('keeps every change of the form when two of them come in one task', async () => {
    const { search, box } = shown([found([])])
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    // No render between the three: each handler must build on the state as it is, not as it was drawn.
    await act(async () => {
      screen.getByRole('button', { name: '正则' }).click()
      screen.getByRole('checkbox', { name: '只看我说的' }).click()
      setValue.call(box(), 'a+b')
      box().dispatchEvent(new Event('input', { bubbles: true }))
    })
    fireEvent.submit(box().form!)
    await settle()
    expect(search.mock.calls[0]![0]).toMatchObject({
      content: { kind: 'regex', pattern: 'a+b' },
      kinds: ['message.user'],
    })
  })

  it('writes a refusal under the line of switches, in words and in a neutral voice', async () => {
    const { ask } = shown([
      { outcome: 'invalid', body: { field: 'query', reason: 'pattern-invalid' } },
    ])
    await ask('(')
    const notice = screen.getByText('这条正则写得不对。').closest('[data-inline-notice]')
    expect(notice?.getAttribute('data-tone')).toBe('neutral')
    expect(notice?.closest('form')).toBe(box().form)
    expect(document.querySelector('.omne-search-ways')?.nextElementSibling).toBe(notice)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the row a hit is shown at', () => {
  it('is the row of the entry, or the nearest row before it', () => {
    const rows = ['2', '5', '9', 'live', '12']
    expect(rowFor(rows, '5')).toBe('5')
    expect(rowFor(rows, '7')).toBe('5')
    expect(rowFor(rows, '100')).toBe('12')
    expect(rowFor(rows, '1')).toBeNull()
    expect(rowFor(rows, 'x')).toBeNull()
    expect(rowFor([], '3')).toBeNull()
  })

  it('opening a hit opens its session, turns to the conversation and marks the message', async () => {
    const scrolled: string[] = []
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolled.push(this.closest('[data-entry]')?.getAttribute('data-entry') ?? '')
    }
    const fake = createFakeClient()
    const { shell } = await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    fireEvent.change(box(), { target: { value: '结果' } })
    fireEvent.submit(box().form!)
    // The hit is a tool result: it is drawn inside the reply before it, so that reply is shown.
    ;(await fake.next('search-history')).answer(
      found([
        hit('3', { kind: 'message.tool', snippet: { before: '', match: '结果', after: '' } }),
      ]),
    )
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /工具结果/u }))
    expect(shell.navigated).toEqual(['conversation'])
    ;(await fake.next('read-history')).answer({
      outcome: 'succeeded',
      body: page(
        [
          userEntry('1', '1', '问'),
          assistantEntry('2', '2', '我来查'),
          toolResultEntry('3', '3', 'call-x', '结果'),
          assistantEntry('4', '4', '查到了'),
        ],
        '4',
      ),
    })
    await settle()
    const marked = [...document.querySelectorAll('[data-found="true"]')]
    expect(marked.map(node => node.getAttribute('data-entry'))).toEqual(['3'])
    expect(scrolled).toEqual(['3'])
    expect(marked[0]!.textContent).toContain('结果')
  })

  it('names a hit of a session the open list does not know as the answer does, and reads no list for it', async () => {
    const fake = createFakeClient()
    await mountModule(fake.client, TENANT)
    ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
    await settle()
    fireEvent.change(box(), { target: { value: '受理' } })
    fireEvent.submit(box().form!)
    const gone = hit('4', { session: 'ses_gone', title: '旧的', archived: true })
    const untitled = hit('3', { session: 'ses_new', title: null, archived: false })
    ;(await fake.next('search-history')).answer(found([gone, untitled]))
    await settle()
    expect((await fake.next('list-archived-sessions')).body).toMatchObject({
      titleContains: '受理',
    })
    const names = screen.getAllByRole('heading', { level: 2 }).map(name => name.textContent)
    expect(names).toEqual(['旧的 · 已归档', '新会话'])
  })

  it('keeps one ask at a time and gives it up once it is taken', () => {
    const focus = new EntryFocus()
    const seen: unknown[] = []
    const stop = focus.subscribe(() => seen.push(focus.read()))
    focus.set({ session: 'a', entry: '1' })
    focus.set(null)
    stop()
    focus.set({ session: 'b', entry: '2' })
    expect(seen).toEqual([{ session: 'a', entry: '1' }, null])
    expect(focus.read()).toEqual({ session: 'b', entry: '2' })
  })
})
