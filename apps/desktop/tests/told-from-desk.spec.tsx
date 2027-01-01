// @vitest-environment happy-dom
import { act, cleanup } from '@testing-library/react'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import type * as StayModule from '../src/page/shell/desk/stay.ts'
import { SETTINGS, chatPage, section, settingsPage, setup } from './support/shell-setup.tsx'

const desk = vi.hoisted(() => ({ told: undefined as StayModule.DeskTold | undefined }))

/** The figure lies on the desk; what the shell hands the stay for a press on the note there is kept for the case. */
vi.mock('../src/page/shell/desk/stay.ts', async original => ({
  ...(await original<typeof StayModule>()),
  useStay: (...given: unknown[]) => {
    desk.told = given.at(-1) as StayModule.DeskTold
    return { away: true, deskRoom: true, hand: () => false, recall: () => undefined }
  },
}))

afterEach(cleanup)

const back = defineUiModule({
  name: 'fake-back',
  needs: {},
  apply(shell) {
    shell.contribute('back', { id: 'canvas', render: () => null })
  },
})

it('形在桌面上、窗口露着反面时点告知笺：先翻回正面，再去它指的那一页（产品场景 38）', async () => {
  const t = await setup({ login: 'signed-in', modules: [chatPage, settingsPage, back] })
  await t.provide(SETTINGS)
  const { shell } = await t.module('m')
  act(() => t.state.face.turn())
  expect(t.state.face.get()).toBe('back')
  const action = { label: '去看看', page: 'settings' }
  act(() => shell.toast({ id: 'a', tone: 'attention', title: '有一条', action }))
  expect(desk.told?.said()?.text).toBe('有一条')
  act(() => desk.told?.open())
  expect(t.state.face.get()).toBe('front')
  expect(section('settings')?.hidden).toBe(false)
  expect(desk.told?.said()).toBeNull()
})
