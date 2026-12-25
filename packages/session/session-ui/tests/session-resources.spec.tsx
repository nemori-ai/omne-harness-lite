// @vitest-environment happy-dom
import { act, cleanup, screen } from '@testing-library/react'
import { providedOn } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  sessionResourcesKey,
  type SessionResource,
  type WorkspaceChoiceSource,
} from '../src/cordis.ts'
import { resourceOf } from '../src/model/session-resources.ts'
import type { WorkspaceSelectionView } from '../src/model/workspace-selection.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule, providerOf, TAKEN } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SHOP = { workspace: 'wsp_shop', instance: 'wsi_shop' }
const AT_SHOP = { kind: 'workspace' as const, ...SHOP }

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

const settle = () =>
  act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })

const read = (given: object): WorkspaceSelectionView =>
  ({
    kind: 'read',
    resource: null,
    state: 'default',
    directory: null,
    roots: [],
    reason: null,
    revision: '1',
    ...given,
  }) as WorkspaceSelectionView

it('what a selection says a session works in', () => {
  const cases: [WorkspaceSelectionView, SessionResource][] = [
    [{ kind: 'unread' }, { kind: 'unread' }],
    [
      { kind: 'unreadable', reason: 'denied' },
      { kind: 'unreadable', reason: 'denied' },
    ],
    [read({}), { kind: 'none' }],
    [
      read({ resource: AT_SHOP, state: 'attached', directory: '/srv/shop/' }),
      {
        kind: 'attached',
        through: null,
        places: [
          {
            ...SHOP,
            subdirectory: null,
            name: 'shop',
            writable: true,
            standing: { kind: 'usable', directory: '/srv/shop/' },
          },
        ],
      },
    ],
  ]
  for (const [view, resource] of cases) expect(resourceOf(view, null)).toEqual(resource)
  expect(
    resourceOf(
      read({ resource: AT_SHOP, state: 'unusable', reason: 'instance-unavailable' }),
      null,
    ),
  ).toMatchObject({ places: [{ standing: { kind: 'unusable', reason: '这个实例现在用不了' } }] })
  expect(
    resourceOf(
      read({
        resource: { kind: 'drb', drb: 'drb_1' },
        state: 'drb',
        roots: [{ member: 'site', directory: '/srv/site' }],
      }),
      '改版',
    ),
  ).toMatchObject({
    through: { drb: 'drb_1', title: '改版', unusable: null },
    places: [{ name: 'site', standing: { kind: 'unread' } }],
  })
})

it('another module reads what the open session works in, hears when it is another, and opens its choice', async () => {
  const fake = createFakeClient()
  const { root, shell } = await mountModule(fake.client, TENANT)
  const list: WorkspaceChoiceSource = {
    list: async () => ({
      kind: 'listed',
      choices: [{ ...SHOP, label: 'shop', selectable: true, note: null }],
    }),
  }
  providerOf(root, TAKEN.workspaceChoices).attach(list)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  const resources = providedOn(shell, sessionResourcesKey)!
  expect(resources.choose(TENANT, 'ses_a')).toBe(false)
  const heard = vi.fn()
  const stop = resources.subscribe(TENANT, 'ses_a', heard)
  ;(await fake.next('read-resource-selection')).answer({
    outcome: 'succeeded',
    body: {
      resource: null,
      state: 'default',
      directory: null,
      roots: [],
      reason: null,
      revision: '1',
    },
  })
  await settle()
  expect(heard).toHaveBeenCalled()
  const now = resources.read(TENANT, 'ses_a')
  expect(now).toEqual({ kind: 'none' })
  expect(resources.read(TENANT, 'ses_a')).toBe(now)
  stop()
  act(() => screen.getByRole('button', { name: '甲' }).click())
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1') })
  await settle()
  expect(screen.queryByRole('option', { name: 'shop' })).toBeNull()
  let opened = false
  act(() => {
    opened = resources.choose(TENANT, 'ses_a')
  })
  expect(opened).toBe(true)
  expect(await screen.findByRole('option', { name: 'shop' })).toBeTruthy()
  expect(resources.choose(TENANT, 'ses_b')).toBe(false)
})
