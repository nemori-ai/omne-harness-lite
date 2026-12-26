// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  sessionResourcesKey,
  type DrbChoiceSource,
  type WorkspaceChoiceSource,
} from '../src/cordis.ts'
import { attachedHere, attachedWorld, placed } from './fixtures/attached-world.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SHOP = { kind: 'workspace', workspace: 'wsp_shop', instance: 'wsi_shop' }
const DRB = { kind: 'drb', drb: 'drb_1' }
const base = { state: 'default', directory: null, roots: [], reason: null, revision: '1' }
const attached = (name: string, rest: object = {}) => ({
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  subdirectory: null,
  name,
  writable: true,
  state: 'usable',
  directory: `/srv/${name}`,
  reason: null,
  ...rest,
})
const place = (name: string, rest: object = {}) => ({
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  subdirectory: null,
  name,
  writable: true,
  standing: { kind: 'usable', directory: `/srv/${name}` },
  ...rest,
})

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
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

async function answer(fake: FakeClient, body: object): Promise<void> {
  ;(await fake.next('read-resource-selection')).answer({
    outcome: 'succeeded',
    body: { ...base, ...body },
  })
  await settle()
}

async function opened(): Promise<FakeClient & { root: Mounted['root']; shell: Mounted['shell'] }> {
  const fake = createFakeClient()
  const { root, shell } = await mountModule(fake.client, TENANT)
  fireEvent.click(screen.getByRole('button', { name: '新建会话' }))
  ;(await fake.next('create-session')).answer({
    outcome: 'succeeded',
    body: { session: 'ses_a', recovered: false },
  })
  await settle()
  return Object.assign(fake, { root, shell })
}
type Mounted = Awaited<ReturnType<typeof mountModule>>

const resourcesOn = (shell: Mounted['shell']) => providedOn(shell, sessionResourcesKey)!

describe('what a session works in, as another module of the page reads it', () => {
  it.each([
    ['nothing: files are not limited', { resource: null }, { kind: 'none' }],
    [
      'all taken away: nothing is within reach',
      { resource: null, emptied: true },
      { kind: 'emptied' },
    ],
    [
      'one workspace',
      { resource: SHOP, state: 'attached', directory: '/srv/shop', attached: [attached('shop')] },
      { kind: 'attached', through: null, places: [place('shop')] },
    ],
    [
      'one workspace that cannot be used: it keeps its name, with why',
      {
        resource: SHOP,
        state: 'unusable',
        reason: 'not-permitted',
        attached: [
          attached('shop', { state: 'unusable', directory: null, reason: 'not-permitted' }),
        ],
      },
      {
        kind: 'attached',
        through: null,
        places: [
          place('shop', {
            standing: { kind: 'unusable', reason: '没有在这个工作区里工作的权限', path: null },
          }),
        ],
      },
    ],
    [
      'several through a DRB: the main one first, one read only, one that cannot be used, one that did not answer',
      {
        resource: DRB,
        state: 'drb',
        directory: '/srv/shop',
        attached: [
          attached('shop'),
          attached('docs', { writable: false, subdirectory: 'guide' }),
          attached('old', { state: 'unusable', directory: null, reason: 'gives-nothing' }),
          attached('far', { state: 'unread', directory: null, reason: 'no-answer' }),
        ],
      },
      {
        kind: 'attached',
        through: { drb: 'drb_1', title: null, unusable: null, silent: [] },
        places: [
          place('shop'),
          place('docs', { writable: false, subdirectory: 'guide' }),
          place('old', { standing: { kind: 'unusable', reason: '它没有给出目录', path: null } }),
          place('far', { standing: { kind: 'unread', reason: '现在读不出它在哪', path: null } }),
        ],
      },
    ],
    [
      'a DRB that has no workspace',
      { resource: DRB, state: 'drb', directory: '/srv', attached: [] },
      {
        kind: 'attached',
        through: { drb: 'drb_1', title: null, unusable: null, silent: [] },
        places: [],
      },
    ],
    [
      'a DRB of which one that is no workspace did not answer: it says which',
      {
        resource: DRB,
        state: 'drb',
        reason: 'no-answer',
        attached: [attached('shop')],
        silent: [{ member: 'outline', name: '提纲' }],
      },
      {
        kind: 'attached',
        through: { drb: 'drb_1', title: null, unusable: null, silent: ['提纲'] },
        places: [place('shop')],
      },
    ],
    [
      'a DRB that was released',
      {
        resource: DRB,
        state: 'unusable',
        reason: 'this DRB was released: nothing is done through it any more',
        attached: [
          attached('shop', {
            state: 'unusable',
            directory: null,
            reason: 'this DRB was released: nothing is done through it any more',
          }),
        ],
      },
      {
        kind: 'attached',
        through: { drb: 'drb_1', title: null, unusable: '这份 DRB 已经释放', silent: [] },
        places: [
          place('shop', {
            standing: { kind: 'unusable', reason: '这份 DRB 已经释放', path: null },
          }),
        ],
      },
    ],
  ])('%s', async (_name, body, expected) => {
    const fake = await opened()
    const resources = resourcesOn(fake.shell)
    expect(resources.read(TENANT, 'ses_a')).toEqual({ kind: 'unread' })
    await answer(fake, body)
    expect(resources.read(TENANT, 'ses_a')).toEqual(expected)
    expect(resources.read(TENANT, 'ses_a')).toBe(resources.read(TENANT, 'ses_a'))
  })

  it('says when it cannot be read, and asks by itself for a session nothing on the page shows', async () => {
    const fake = await opened()
    const resources = resourcesOn(fake.shell)
    ;(await fake.next('read-resource-selection')).answer({ outcome: 'denied' })
    await settle()
    expect(resources.read(TENANT, 'ses_a')).toEqual({ kind: 'unreadable', reason: 'denied' })
    const heard = vi.fn()
    const stop = resources.subscribe(TENANT, 'ses_b', heard)
    const read = await fake.next('read-resource-selection')
    expect(read.body).toMatchObject({ session: 'ses_b' })
    read.answer({ outcome: 'succeeded', body: { ...base, resource: null } })
    await settle()
    expect(heard).toHaveBeenCalled()
    expect(resources.read(TENANT, 'ses_b')).toEqual({ kind: 'none' })
    stop()
  })

  it('tells of a change: the title of the DRB, and what the lists said changed is read again', async () => {
    const fake = await opened()
    const resources = resourcesOn(fake.shell)
    await answer(fake, { resource: DRB, state: 'drb', attached: [attached('shop')] })
    let told = 0
    const stop = resources.subscribe(TENANT, 'ses_a', () => void (told += 1))
    let changed: () => void = () => undefined
    let title = '写论文'
    const drbs: DrbChoiceSource = {
      list: async () => ({ kind: 'listed', choices: [] }),
      title: async () => title,
      changed: listener => {
        changed = listener
        return () => undefined
      },
    }
    await act(async () => void providerOf(fake.root, TAKEN.drbChoices).attach(drbs))
    await settle()
    expect(resources.read(TENANT, 'ses_a')).toMatchObject({ through: { title: '写论文' } })
    const before = told
    expect(before).toBeGreaterThan(0)
    title = '写书'
    act(() => changed())
    await answer(fake, {
      resource: DRB,
      state: 'drb',
      attached: [attached('shop'), attached('docs')],
    })
    expect(told).toBeGreaterThan(before)
    expect(resources.read(TENANT, 'ses_a')).toMatchObject({
      through: { title: '写书' },
      places: [{ name: 'shop' }, { name: 'docs' }],
    })
    stop()
    const last = told
    act(() => changed())
    await answer(fake, { resource: null })
    expect(told).toBe(last)
  })

  it('one that cannot be used: why as its keeper tells it, and where it was by the list of workspaces', async () => {
    const fake = await opened()
    const resources = resourcesOn(fake.shell)
    const out = { state: 'unusable', directory: null, reason: 'gives-nothing' }
    const wire = { resource: DRB, state: 'drb', attached: [attached('shop', out)] }
    await answer(fake, wire)
    const stop = resources.subscribe(TENANT, 'ses_a', () => undefined)
    const standing = { kind: 'unusable', reason: '它的目录不在了' } as const
    const { source } = attachedWorld(attachedHere([placed('shop', { standing })]))
    await act(async () => void providerOf(fake.root, TAKEN.attachedPlaces).attach(source))
    await answer(fake, wire)
    const choice = {
      workspace: 'wsp_shop',
      instance: 'wsi_shop',
      label: 'shop',
      path: '/srv/shop',
      selectable: false,
      note: '用不了',
    } as const
    await act(
      async () =>
        void providerOf(fake.root, TAKEN.workspaceChoices).attach({
          list: async () => ({ kind: 'listed', choices: [choice] }),
        }),
    )
    await settle()
    expect(resources.read(TENANT, 'ses_a')).toMatchObject({
      places: [{ standing: { kind: 'unusable', reason: '它的目录不在了', path: '/srv/shop' } }],
    })
    stop()
  })

  it('a DRB made only to keep several together for this session is not told of: a person never named it', async () => {
    const fake = await opened()
    const resources = resourcesOn(fake.shell)
    await answer(fake, { resource: DRB, state: 'drb', attached: [attached('shop')] })
    let told = 0
    const stop = resources.subscribe(TENANT, 'ses_a', () => void (told += 1))
    const kept = (named: boolean) =>
      attachedWorld(
        attachedHere([placed('shop')], { drb: { drb: 'drb_1', title: 'shop、docs', named } }),
      ).source
    await act(async () => void providerOf(fake.root, TAKEN.attachedPlaces).attach(kept(false)))
    await answer(fake, { resource: DRB, state: 'drb', attached: [attached('shop')] })
    expect(told).toBeGreaterThan(0)
    expect(resources.read(TENANT, 'ses_a')).toMatchObject({
      kind: 'attached',
      through: null,
      places: [{ name: 'shop' }],
    })
    stop()
  })

  it('opens the choice for the session on show, and says why not for another one or while there is nothing to choose from', async () => {
    const fake = await opened()
    const resources = resourcesOn(fake.shell)
    await answer(fake, { resource: null })
    expect(resources.choose(TENANT, 'ses_a')).toBe('现在没有能选的工作区')
    const list: WorkspaceChoiceSource = {
      list: async () => ({
        kind: 'listed',
        choices: [
          {
            workspace: 'wsp_shop',
            instance: 'wsi_shop',
            label: 'shop',
            path: '/srv/shop',
            selectable: true,
            note: null,
          },
        ],
      }),
    }
    await act(async () => void providerOf(fake.root, TAKEN.workspaceChoices).attach(list))
    await settle()
    expect(resources.choose(TENANT, 'ses_b')).toBe('对话页上现在没有这个控件')
    expect(screen.queryByRole('option')).toBeNull()
    let taken: true | string = ''
    act(() => void (taken = resources.choose(TENANT, 'ses_a')))
    expect(taken).toBe(true)
    expect((await screen.findAllByRole('option')).map(option => option.textContent)).toEqual([
      'shop/srv/shop',
      '不选工作区不限目录，比选了一个能碰到的还多',
    ])
  })
})
