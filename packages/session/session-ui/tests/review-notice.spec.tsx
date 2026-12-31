// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PermissionModeStore, type PermissionMode } from '../src/model/permission-mode.ts'
import { ReviewNotice } from '../src/view/review-notice.tsx'

const kept = new Map<string, string>()
const device = () =>
  ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  }) as unknown as Storage

afterEach(() => {
  cleanup()
  kept.clear()
})

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

async function open(session: string, mode: PermissionMode, from: () => Storage = device) {
  const store = new PermissionModeStore({
    'read-permission-mode': async () => ({ outcome: 'succeeded', body: { mode, revision: '1' } }),
    'change-permission-mode': async () => ({ outcome: 'denied' }),
  } as never)
  const page = render(
    <ReviewNotice store={store} tenant={TENANT} session={session} device={from} />,
  )
  await act(() => store.load(TENANT, session))
  return page
}

const told = () => screen.queryByRole('status')

describe('what changed about the mode that used to ask every time', () => {
  it('is told in the first session found in it, and never again on this device', async () => {
    const first = await open('s-1', 'auto_permission')
    expect(told()?.textContent).toContain('「需要时问我」改成了「替我审」')
    expect(told()?.textContent).toContain('看不成时照旧来问你')
    first.unmount()
    await open('s-2', 'auto_permission')
    expect(told()).toBeNull()
  })

  it('goes away when dismissed', async () => {
    await open('s-1', 'auto_permission')
    fireEvent.click(screen.getByRole('button', { name: '知道了' }))
    expect(told()).toBeNull()
  })

  it.each(['never', 'bypass-permissions'] as const)(
    'says nothing in a session in %s, and is still to be told',
    async mode => {
      const other = await open('s-1', mode)
      expect(told()).toBeNull()
      other.unmount()
      await open('s-2', 'auto_permission')
      expect(told()).not.toBeNull()
    },
  )

  it('is told where the device keeps nothing', async () => {
    await open('s-1', 'auto_permission', () => {
      throw new Error('no storage')
    })
    expect(told()).not.toBeNull()
  })
})
