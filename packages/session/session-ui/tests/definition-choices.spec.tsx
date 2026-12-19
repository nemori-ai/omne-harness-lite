// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { DefinitionChoiceSource, WorkspaceChoiceSource } from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const CODING = { name: 'coding', summary: 'A coding agent with the full tool set.' }
const EDITOR = { name: 'av-editor', summary: 'Makes films and audio with a creator.' }
const listing = (
  choices: readonly (typeof CODING & { unusable?: string })[],
): DefinitionChoiceSource => ({
  list: async () => ({ kind: 'listed', choices }),
})

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const picker = () => screen.queryByRole('button', { name: '新会话的 Agent' })
const newRow = () => document.querySelector('.omne-sessions-new-row')
const said = () => newRow()?.querySelector('.omne-sessions-new-agent')?.textContent ?? null
const holderOf = (root: Context) => providerOf(root, TAKEN.definitionChoices)
async function agentMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(picker()!, { button: 0, ctrlKey: false })
  await settle()
  return screen.getByRole('menu')
}
const create = () => fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
const shownIn = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitemradio')
    .map(item => [item.textContent, item.getAttribute('aria-checked')])
const pickIn = (menu: HTMLElement, name: string) =>
  fireEvent.click(
    within(menu)
      .getAllByRole('menuitemradio')
      .find(item => item.firstElementChild?.nextElementSibling?.textContent === name) as Element,
  )
/** A server that says which definition a creation that names none takes. */
const saying = (fake: ReturnType<typeof createFakeClient>, definition: string | null) =>
  ({
    ...fake.client,
    'read-session-defaults': async () => ({ outcome: 'succeeded', body: { definition } }),
  }) as typeof fake.client
const UNNAMED = { createCallId: expect.any(String), purpose: '' }

it('nobody lists definitions: there is no menu, the server is not asked, and a new session names none', async () => {
  const fake = createFakeClient()
  let asked = 0
  const client = {
    ...fake.client,
    'read-session-defaults': async () => {
      asked += 1
      return { outcome: 'succeeded', body: { definition: 'coding' } }
    },
  } as typeof fake.client
  await mountModule(client, TENANT)
  await settle()
  expect(picker()).toBeNull()
  expect(asked).toBe(0)
  create()
  expect((await fake.next('create-session')).body).toEqual(UNNAMED)
})

it('a list is handed over: the menu has one row a definition, the usual one marked 默认 and checked, the summary in the hint; another one picked is said on the row and the new session is of it', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(saying(fake, 'coding'), TENANT)
  await act(async () => {
    holderOf(root).attach(listing([CODING, EDITOR]))
  })
  await settle()
  expect(picker()!.closest('.omne-sessions-new-row')).toBe(newRow())
  expect(said()).toBeNull()
  const menu = await agentMenu()
  expect(shownIn(menu)).toEqual([
    ['coding默认', 'true'],
    ['av-editor', 'false'],
  ])
  const rows = within(menu).getAllByRole('menuitemradio')
  expect(rows.map(row => row.getAttribute('title'))).toEqual([CODING.summary, EDITOR.summary])
  expect(menu.textContent).not.toContain(EDITOR.summary)
  pickIn(menu, 'av-editor')
  await settle()
  expect(said()).toBe('av-editor')
  create()
  expect((await fake.next('create-session')).body).toEqual({ ...UNNAMED, definition: 'av-editor' })
})

it('a definition the tenant holds and cannot use is a row that says why and cannot be picked; a kept pick of it falls back to the usual one', async () => {
  const WHY = 'the definition broken is not used: its body is refused (summary)'
  const BROKEN = { name: 'broken', summary: '', unusable: WHY }
  const fake = createFakeClient()
  const picks = { read: () => 'broken', write: () => undefined }
  const { root } = await mountModule(saying(fake, 'coding'), TENANT, { definitionPicks: picks })
  await act(async () => {
    holderOf(root).attach(listing([CODING, EDITOR, BROKEN]))
  })
  await settle()
  expect(said()).toBeNull()
  const menu = await agentMenu()
  const rows = within(menu).getAllByRole('menuitemradio')
  expect(rows.map(row => [row.textContent, row.getAttribute('aria-disabled')])).toEqual([
    ['coding默认', null],
    ['av-editor', null],
    [`broken${WHY}用不了`, 'true'],
  ])
  const named = rows[2]?.querySelector('.omne-sessions-new-agent-named')
  expect([...(named?.children ?? [])].map(part => part.textContent)).toEqual(['broken', WHY])
  expect(rows[0]?.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(rows[2]!)
  await settle()
  expect(said()).toBeNull()
  fireEvent.keyDown(menu, { key: 'Escape' })
  await settle()
  create()
  expect((await fake.next('create-session')).body).toEqual(UNNAMED)
})

it('picking the usual one again names no definition', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(saying(fake, 'coding'), TENANT)
  await act(async () => {
    holderOf(root).attach(listing([CODING, EDITOR]))
  })
  await settle()
  pickIn(await agentMenu(), 'av-editor')
  await settle()
  const menu = await agentMenu()
  expect(shownIn(menu)).toEqual([
    ['coding默认', 'false'],
    ['av-editor', 'true'],
  ])
  pickIn(menu, 'coding')
  await settle()
  expect(said()).toBeNull()
  create()
  expect((await fake.next('create-session')).body).toEqual(UNNAMED)
})

it.each([
  ['does not answer', undefined],
  ['says the deployment set none', null],
  ['names one that is not on offer', 'hidden'],
])(
  'the server %s: the menu offers 默认 before the definitions, and picking it names none',
  async (_case, usual) => {
    const fake = createFakeClient()
    const client = usual === undefined ? fake.client : saying(fake, usual)
    const { root } = await mountModule(client, TENANT)
    await act(async () => {
      holderOf(root).attach(listing([CODING, EDITOR]))
    })
    await settle()
    const menu = await agentMenu()
    expect(shownIn(menu)).toEqual([
      ['默认', 'true'],
      ['coding', 'false'],
      ['av-editor', 'false'],
    ])
    pickIn(menu, 'coding')
    await settle()
    expect(said()).toBe('coding')
    fireEvent.click(within(await agentMenu()).getByRole('menuitemradio', { name: '默认' }))
    await settle()
    expect(said()).toBeNull()
    create()
    expect((await fake.next('create-session')).body).toEqual(UNNAMED)
  },
)

it('each opening of the menu reads the list again; a picked definition that is no longer offered falls back to the usual one', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(saying(fake, 'coding'), TENANT)
  let offered = [CODING, EDITOR]
  let reads = 0
  await act(async () => {
    holderOf(root).attach({
      list: async () => {
        reads += 1
        return { kind: 'listed', choices: offered }
      },
    })
  })
  await settle()
  pickIn(await agentMenu(), 'av-editor')
  await settle()
  expect(said()).toBe('av-editor')
  const before = reads
  offered = [CODING]
  const menu = await agentMenu()
  expect(reads).toBeGreaterThan(before)
  expect(shownIn(menu)).toEqual([['coding默认', 'true']])
  expect(said()).toBeNull()
  fireEvent.keyDown(menu, { key: 'Escape' })
  await settle()
  create()
  expect((await fake.next('create-session')).body).toEqual(UNNAMED)
})

it('the pick is kept for the tenant: a kept one is in force from the start, and each pick is written, the usual one as the empty text', async () => {
  const fake = createFakeClient()
  const kept = new Map([[TENANT, 'av-editor']])
  const written: (readonly [string, string])[] = []
  const { root } = await mountModule(saying(fake, 'coding'), TENANT, {
    definitionPicks: {
      read: tenant => kept.get(tenant) ?? null,
      write: (tenant, name) => {
        written.push([tenant, name])
      },
    },
  })
  await act(async () => {
    holderOf(root).attach(listing([CODING, EDITOR]))
  })
  await settle()
  expect(said()).toBe('av-editor')
  create()
  expect((await fake.next('create-session')).body).toEqual({ ...UNNAMED, definition: 'av-editor' })
  const menu = await agentMenu()
  expect(shownIn(menu)).toEqual([
    ['coding默认', 'false'],
    ['av-editor', 'true'],
  ])
  pickIn(menu, 'coding')
  await settle()
  expect(said()).toBeNull()
  pickIn(await agentMenu(), 'av-editor')
  await settle()
  expect(written).toEqual([
    [TENANT, ''],
    [TENANT, 'av-editor'],
  ])
})

it('a kept pick that names what is now the usual one is the usual one: nothing is said on the row and the new session names none', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(saying(fake, 'coding'), TENANT, {
    definitionPicks: { read: () => 'coding', write: () => undefined },
  })
  await act(async () => {
    holderOf(root).attach(listing([CODING, EDITOR]))
  })
  await settle()
  expect(said()).toBeNull()
  create()
  expect((await fake.next('create-session')).body).toEqual(UNNAMED)
  expect(shownIn(await agentMenu())[0]).toEqual(['coding默认', 'true'])
})

it.each([
  ['the list cannot be read', { kind: 'unavailable', reason: '连不上服务' } as const],
  ['the list is empty', { kind: 'listed', choices: [] } as const],
])('%s: there is no menu and a new session is made as before', async (_case, answer) => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  await act(async () => {
    holderOf(root).attach({ list: async () => answer })
  })
  await settle()
  expect(picker()).toBeNull()
  create()
  expect((await fake.next('create-session')).body).toEqual(UNNAMED)
})

it('the Agent and the workspace are picked side by side, and the new session carries both; the source taken away takes its menu only', async () => {
  const fake = createFakeClient()
  const { root } = await mountModule(fake.client, TENANT)
  const BLOG = { workspace: 'wsp_blog', instance: 'wsi_blog' }
  const places: WorkspaceChoiceSource = {
    list: async () => ({
      kind: 'listed',
      choices: [{ ...BLOG, label: 'blog', selectable: true, note: null }],
    }),
  }
  let withdraw: () => void = () => {}
  await act(async () => {
    withdraw = holderOf(root).attach(listing([CODING, EDITOR]))
    providerOf(root, TAKEN.workspaceChoices).attach(places)
  })
  await settle()
  expect(newRow()?.children).toHaveLength(3)
  pickIn(await agentMenu(), 'av-editor')
  await settle()
  fireEvent.pointerDown(screen.getByRole('button', { name: '新会话的工作区' }), {
    button: 0,
    ctrlKey: false,
  })
  await settle()
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'blog' }))
  await settle()
  create()
  expect((await fake.next('create-session')).body).toEqual({
    createCallId: expect.any(String),
    purpose: '',
    definition: 'av-editor',
    resource: { kind: 'workspace', ...BLOG },
  })
  await act(async () => {
    withdraw()
  })
  await settle()
  expect(picker()).toBeNull()
  expect(screen.getByRole('button', { name: '新会话的工作区' })).toBeTruthy()
})
