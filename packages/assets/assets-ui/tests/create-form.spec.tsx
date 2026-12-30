// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { JsonValue } from '@omne-harness/json-text'
import { AssetsPage, createGovernance } from '../src/index.ts'
import { PageLeavesContext } from '../src/view/category-head.tsx'
import { assetRow, serveAssetReads } from './fixtures/asset-reads.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { namesOf } from './fixtures/names.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeAll(stubAnimation)

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function serveSettings(fake: FakeClient): void {
  void (async () => {
    for (;;)
      (await fake.next('list-settings')).answer({
        outcome: 'succeeded',
        body: { items: [], next: null, completeness: 'complete' },
      })
  })()
}

const text = (value: string): JsonValue => ({ kind: 'string', value })
const object = (entries: Record<string, JsonValue>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})
const array = (...items: JsonValue[]): JsonValue => ({ kind: 'array', items })

const FIELDS_SCHEMA = object({
  type: text('object'),
  properties: object({
    url: object({ type: text('string'), title: text('地址') }),
    mode: object({ enum: array(text('fast'), text('slow')) }),
    enabled: object({ type: text('boolean') }),
    depth: object({ type: text('integer') }),
  }),
  required: array(text('url')),
})
const LIMITS = { files: 2, fileBytes: 8, totalBytes: 12 }

async function shown(detail: unknown, hint: string | null = null, listed = ['taken']) {
  const fake = createFakeClient()
  serveSettings(fake)
  serveAssetReads(
    fake,
    listed.map(name => assetRow('note', name)),
    undefined,
    { detail, hint },
  )
  render(
    <AssetsPage
      governance={createGovernance({ client: fake.client })}
      tenant={TENANT}
      categoryNames={namesOf({ note: '笔记' })}
    />,
  )
  await settle()
  await settle()
  return fake
}

async function openForm(): Promise<ReturnType<typeof within>> {
  fireEvent.click(screen.getByRole('button', { name: '新建' }))
  await settle()
  return within(screen.getByRole('form', { name: '新建' }))
}

const named = (form: ReturnType<typeof within>, name: string) =>
  fireEvent.change(form.getByLabelText('名字（必填）'), { target: { value: name } })

it('F1 新建的方式是 none 时没有「新建」', async () => {
  await shown({ kind: 'none' })
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('笔记')
  expect(screen.queryByRole('button', { name: '新建' })).toBeNull()
})

it('F2 数据型：照 schema 每个属性一个控件，必填的标出来，提交的正文就是填的值；类别的提示只当文本', async () => {
  const fake = await shown({ kind: 'data', schema: FIELDS_SCHEMA }, '<b>先</b>填地址。')
  const form = await openForm()
  expect(form.getByText('<b>先</b>填地址。')).toBeTruthy()
  named(form, 'notes')
  fireEvent.change(form.getByLabelText('地址（必填）'), { target: { value: 'https://x' } })
  fireEvent.click(form.getByRole('radio', { name: 'slow' }))
  fireEvent.click(form.getByRole('switch', { name: 'enabled' }))
  fireEvent.change(form.getByLabelText('depth'), { target: { value: '3' } })
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  const sent = await fake.next('create-asset')
  expect(sent.body).toMatchObject({
    category: 'note',
    name: 'notes',
    body: object({
      url: text('https://x'),
      mode: text('slow'),
      enabled: { kind: 'boolean', value: true },
      depth: { kind: 'number', lexeme: '3' },
    }),
  })
  sent.answer({ outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } })
  await settle()
  expect(screen.queryByRole('form', { name: '新建' })).toBeNull()
})

it('F7 被拒照服务端的原因说；结果不明给「再确认一次」，确认用同一个操作标识，答原结局就照它写', async () => {
  const fake = await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const form = await openForm()
  named(form, 'notes')
  fireEvent.change(form.getByLabelText('地址（必填）'), { target: { value: 'https://x' } })
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  ;(await fake.next('create-asset')).answer({
    outcome: 'invalid',
    body: { reason: '地址不通', missing: ['url'] },
  })
  await settle()
  expect(form.getByText('服务端没有收下：地址不通。缺：url。')).toBeTruthy()

  fireEvent.click(form.getByRole('button', { name: '提交' }))
  const sent = await fake.next('create-asset')
  sent.answer({ outcome: 'unknown' })
  await settle()
  expect(form.getByText(/结果不明/)).toBeTruthy()
  fireEvent.click(form.getByRole('button', { name: '再确认一次' }))
  const recall = await fake.next('query-asset-operation')
  expect(recall.body).toMatchObject({
    operation: (sent.body as { operation: string }).operation,
    request: { kind: 'create-asset', name: 'notes' },
  })
  recall.answer({ outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } })
  await settle()
  expect(screen.queryByRole('form', { name: '新建' })).toBeNull()
})

it('F3 一个数字框里不是数：说出来，不能提交', async () => {
  await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const form = await openForm()
  named(form, 'notes')
  fireEvent.change(form.getByLabelText('depth'), { target: { value: 'three' } })
  expect(form.getByText('「depth」不是一个数。')).toBeTruthy()
  expect((form.getByRole('button', { name: '提交' }) as HTMLButtonElement).disabled).toBe(true)
})

it('F4 认不得的形状退到一个 JSON 文本框，仍能提交；不合法的 JSON 不提交', async () => {
  const nested = object({
    type: text('object'),
    properties: object({ deep: object({ type: text('object') }) }),
  })
  const fake = await shown({ kind: 'data', schema: nested })
  const form = await openForm()
  named(form, 'notes')
  const box = form.getByRole('textbox', { name: '正文（JSON）' })
  expect(form.getByText('正文（JSON）').tagName).toBe('LABEL')
  expect(form.getByText('这一类的正文不能逐项填，整份写成一段 JSON。')).toBeTruthy()
  fireEvent.change(box, { target: { value: '{nope' } })
  expect(form.getByText('这不是一段合法的 JSON。')).toBeTruthy()
  expect((form.getByRole('button', { name: '提交' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(box, { target: { value: '{"deep":{"a":1}}' } })
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  expect((await fake.next('create-asset')).body).toMatchObject({
    body: object({ deep: object({ a: { kind: 'number', lexeme: '1' } }) }),
  })
})

it('F5 同名已在持：提交之前写明会成为它的新版本', async () => {
  await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const form = await openForm()
  named(form, 'taken')
  expect(form.getByText('已有同名的 taken：提交后会成为它的新版本。')).toBeTruthy()
  expect(accessibleDescription(form.getByLabelText('名字（必填）'))).toBe(
    '已有同名的 taken：提交后会成为它的新版本。',
  )
  named(form, 'fresh')
  expect(form.getByLabelText('名字（必填）').hasAttribute('aria-describedby')).toBe(false)
})

/** What a screen reader reads after the field's name: the text its description points at. */
const accessibleDescription = (field: HTMLElement): string | undefined =>
  document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent ?? undefined

function picked(path: string, content: string): File {
  const file = new File([content], path.split('/').at(-1)!)
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

it('F6 目录型：选完显示文件数与总字节，超上限先说明；提交分段送，进度取自服务端的答复', async () => {
  const fake = await shown({ kind: 'directory', limits: LIMITS })
  const form = await openForm()
  named(form, 'review')
  expect(form.getByRole('button', { name: '选择目录' })).toBeTruthy()
  fireEvent.change(document.querySelector('form input[type="file"]')!, {
    target: {
      files: [
        picked('review/SKILL.md', '0123456789'),
        picked('review/a.txt', 'abc'),
        picked('review/b.txt', 'd'),
      ],
    },
  })
  await settle()
  expect(form.getByText('3 个文件，14 字节')).toBeTruthy()
  expect(form.getByText(/文件数超过这一类的上限 2 个.*仍可以提交，以服务端的答复为准/)).toBeTruthy()
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  const begin = await fake.next('begin-asset-upload')
  expect(begin.body).toMatchObject({
    name: 'review',
    manifest: [
      { path: 'SKILL.md', bytes: 10 },
      { path: 'a.txt', bytes: 3 },
      { path: 'b.txt', bytes: 1 },
    ],
  })
  begin.answer({ outcome: 'succeeded', body: { partBytes: 64, received: [] } })
  const append = await fake.next('append-asset-upload')
  append.answer({ outcome: 'succeeded', body: { received: 10 } })
  await settle()
  expect(form.getByText('正在上传 10 字节 / 14 字节')).toBeTruthy()
})

it('F8 新建成功：表单收起，回执不留，焦点给列表里新的那一行', async () => {
  const fake = await shown({ kind: 'data', schema: FIELDS_SCHEMA }, null, ['taken', 'notes'])
  const form = await openForm()
  named(form, 'notes')
  fireEvent.change(form.getByLabelText('地址（必填）'), { target: { value: 'https://x' } })
  const submit = form.getByRole('button', { name: '提交' }) as HTMLButtonElement
  submit.focus()
  fireEvent.click(submit)
  const sent = await fake.next('create-asset')
  sent.answer({ outcome: 'succeeded', body: { version: 'v', holding: 'h', changed: true } })
  await settle()
  await settle()
  expect(screen.queryByRole('form', { name: '新建' })).toBeNull()
  expect(screen.getByRole('button', { name: '新建' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText(/已成为 notes 的新版本|已新建 notes/)).toBeNull()
  expect(document.activeElement?.getAttribute('data-asset-row')).toBe('notes')
})

it('F10 离开资产页再回来，展开着的表单收起，填了一半的不留', async () => {
  const fake = createFakeClient()
  serveSettings(fake)
  serveAssetReads(fake, [assetRow('note', 'taken')], undefined, {
    detail: { kind: 'data', schema: FIELDS_SCHEMA },
    hint: null,
  })
  let count = 0
  const listeners = new Set<() => void>()
  const leaves = {
    count: () => count,
    subscribe: (listener: () => void) => (
      listeners.add(listener),
      () => listeners.delete(listener)
    ),
  }
  render(
    <PageLeavesContext.Provider value={leaves}>
      <AssetsPage
        governance={createGovernance({ client: fake.client })}
        tenant={TENANT}
        categoryNames={namesOf({ note: '笔记' })}
      />
    </PageLeavesContext.Provider>,
  )
  await settle()
  await settle()
  const form = await openForm()
  named(form, 'half')
  act(() => {
    count += 1
    for (const listener of listeners) listener()
  })
  await settle()
  expect(screen.queryByRole('form', { name: '新建' })).toBeNull()
  expect(screen.getByRole('button', { name: '新建' }).getAttribute('aria-expanded')).toBe('false')
  const again = await openForm()
  expect((again.getByLabelText('名字（必填）') as HTMLInputElement).value).toBe('')
})

it('F9 被拒的原因码说成人话：目录里缺清单就说缺哪个文件', async () => {
  const fake = await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const form = await openForm()
  named(form, 'notes')
  fireEvent.change(form.getByLabelText('地址（必填）'), { target: { value: 'https://x' } })
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  ;(await fake.next('create-asset')).answer({
    outcome: 'invalid',
    body: { reason: 'manifest-missing: the package has no SKILL.md' },
  })
  await settle()
  expect(form.getByRole('alert').textContent).toBe('目录根下没有 SKILL.md。')
})

it('F6 选完一次就清空文件框：改了目录里的文件，再选同一个目录还会读一遍', async () => {
  await shown({ kind: 'directory', limits: LIMITS })
  const form = await openForm()
  const box = document.querySelector('form input[type="file"]')!
  const cleared = vi.fn()
  Object.defineProperty(box, 'value', { get: () => 'review', set: cleared })
  fireEvent.change(box, { target: { files: [picked('review/SKILL.md', 'abc')] } })
  await settle()
  expect(form.getByText('1 个文件，3 字节')).toBeTruthy()
  expect(cleared.mock.calls).toEqual([['']])
})

it('F13 目录型带 nameAt：选好目录，名字取自它写的那一处；改成别的，提交之前写明服务端不会收下', async () => {
  await shown({ kind: 'directory', limits: LIMITS, nameAt: 'plugin.json#/name' })
  const form = await openForm()
  const box = form.getByLabelText('名字（必填）') as HTMLInputElement
  const choose = (name: string) =>
    fireEvent.change(document.querySelector('form input[type="file"]')!, {
      target: { files: [picked(`dir/plugin.json`, JSON.stringify({ schema: 1, name }))] },
    })
  choose('notes-page')
  await settle()
  expect(box.value).toBe('notes-page')
  expect(box.hasAttribute('aria-describedby')).toBe(false)
  named(form, 'notes')
  const said = 'plugin.json 里写的名字是 notes-page，和这里填的不同：服务端不会收下。'
  expect(accessibleDescription(box)).toBe(said)
  choose('other')
  await settle()
  expect(box.value, 'a name the person typed is theirs').toBe('notes')
  named(form, 'other')
  expect(box.hasAttribute('aria-describedby')).toBe(false)
})

it.each([
  [
    'name-mismatch: the manifest names notes-page; it is published as notes',
    '清单里写的名字是 notes-page，填的是 notes；改成一样再提交。',
  ],
  ['not-json: plugin.json line 5', 'plugin.json 不是合法的 JSON，错在第 5 行。'],
  ['not-json: plugin.json', 'plugin.json 不是合法的 JSON。'],
])('F14 清单的原因码说成中文：%s', async (reason, sentence) => {
  const fake = await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const form = await openForm()
  named(form, 'notes')
  fireEvent.change(form.getByLabelText('地址（必填）'), { target: { value: 'https://x' } })
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  ;(await fake.next('create-asset')).answer({ outcome: 'invalid', body: { reason } })
  await settle()
  expect(form.getByRole('alert').textContent).toBe(sentence)
})

it('P0 the create button, the form and its submit carry their parts', async () => {
  await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
  expect(on('assets.category.create')[0]?.textContent).toBe('新建')
  expect(on('assets.create')).toHaveLength(0)
  await openForm()
  expect(on('assets.create')[0]?.tagName).toBe('FORM')
  expect(on('assets.create.submit')[0]?.textContent).toBe('提交')
})

it('F11 按「新建」表单原地展开，焦点进名字；按「收起」焦点留在「新建」', async () => {
  await shown({ kind: 'data', schema: FIELDS_SCHEMA })
  const form = await openForm()
  expect(document.activeElement).toBe(form.getByLabelText('名字（必填）'))
  expect(document.querySelector('[data-expand]')?.getAttribute('data-open')).toBe('true')
  const toggle = screen.getByRole('button', { name: '收起' })
  fireEvent.click(toggle)
  await settle()
  expect(screen.queryByRole('form', { name: '新建' })).toBeNull()
  expect(toggle.textContent).toBe('新建')
})

it('F12 单选写 schema 给的名字与说明（oneOf 的 const 与 title），提交的仍是原值', async () => {
  const schema = object({
    type: text('object'),
    properties: object({
      mode: object({
        oneOf: array(
          object({ const: text('fast'), title: text('快'), description: text('少想一点') }),
          object({ const: text('slow'), title: text('慢') }),
        ),
      }),
    }),
  })
  const fake = await shown({ kind: 'data', schema })
  const form = await openForm()
  named(form, 'notes')
  expect(form.getByText('少想一点')).toBeTruthy()
  fireEvent.click(form.getByRole('radio', { name: '慢' }))
  fireEvent.click(form.getByRole('button', { name: '提交' }))
  const sent = await fake.next('create-asset')
  expect(sent.body).toMatchObject({ body: object({ mode: text('slow') }) })
})
