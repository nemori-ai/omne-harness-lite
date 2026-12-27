// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@omne-harness/ui-kit'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SessionOwnSettings } from '../src/model/session-own-settings.ts'
import { OwnSettings } from '../src/view/session-own-settings.tsx'

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const NAME = { providerId: 'session', definitionId: 'handoffs', item: 'unlimited' }
const UNSET = { kind: 'unset' }
const flip = (value: boolean) => ({ kind: 'set', value: { kind: 'boolean', value } })
const schema = (type: string) => ({
  kind: 'object',
  entries: [{ key: 'type', value: { kind: 'string', value: type } }],
})
const setting = (more: object = {}) => ({
  setting: NAME,
  title: '不限交接次数',
  purpose: '',
  appliesAt: '',
  consequence: '越早的细节丢得越多。',
  valueSchema: schema('boolean'),
  own: UNSET,
  outer: flip(false),
  effective: { value: flip(false), source: 'default' },
  locked: false,
  ...more,
})

async function menu(read: unknown, changed: unknown = { outcome: 'succeeded', body: {} }) {
  const change = vi.fn(async (_body: unknown) => changed)
  const client = { 'list-session-settings': async () => read, 'set-session-setting': change }
  const say = vi.fn()
  await act(async () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>更多</DropdownMenuTrigger>
        <DropdownMenuContent>
          <OwnSettings
            store={new SessionOwnSettings(client as never)}
            tenant={TENANT}
            session="s-1"
            say={say}
          />
        </DropdownMenuContent>
      </DropdownMenu>,
    )
  })
  const face = () => screen.queryByRole('menuitem')
  return {
    change,
    say,
    face,
    async open() {
      await act(async () => fireEvent.keyDown(face()!, { key: 'ArrowRight' }))
      return screen.getAllByRole('menuitemradio')
    },
    choose: (name: string | RegExp) =>
      act(async () => fireEvent.click(screen.getByRole('menuitemradio', { name }))),
  }
}
const read = (...settings: readonly object[]) => ({ outcome: 'succeeded', body: { settings } })

describe('the settings of one session in its menu', () => {
  it('follow what holds for all until set for this one; the choice says what may come of it', async () => {
    const { face, open, choose, change } = await menu(read(setting()))
    expect(face()?.textContent).toBe('不限交接次数关')
    const options = await open()
    expect(options.map(({ textContent }) => textContent)).toEqual([
      '跟随全局（关）',
      '只对这一段打开越早的细节丢得越多。',
      '只对这一段关上',
    ])
    expect(options[0]?.getAttribute('aria-checked')).toBe('true')
    await choose(/^只对这一段打开/u)
    expect(change).toHaveBeenCalledWith(
      expect.objectContaining({ session: 's-1', setting: NAME, value: flip(true) }),
    )
  })

  it('go back to what holds for all by clearing, and the face says when it is only this one', async () => {
    const own = { own: flip(true), effective: { value: flip(true), source: 'session' } }
    const { face, open, choose, change } = await menu(read(setting(own)))
    expect(face()?.textContent).toBe('不限交接次数开，只对这一段')
    await open()
    await choose('跟随全局（关）')
    expect(change).toHaveBeenCalledWith(expect.objectContaining({ value: UNSET }))
  })

  it('offer nothing where a layer above locked it, but to let go what was set before', async () => {
    const locked = await menu(read(setting({ locked: true })))
    expect(locked.face()?.textContent).toBe('不限交接次数关，上层锁定')
    expect(locked.face()?.getAttribute('aria-disabled')).toBe('true')
    cleanup()
    const { open } = await menu(read(setting({ locked: true, own: flip(true) })))
    expect((await open()).map(option => option.getAttribute('aria-disabled'))).toEqual([
      null,
      'true',
      'true',
    ])
  })

  it('say why a change did not take, and that one is not known to have', async () => {
    for (const [changed, words] of [
      [{ outcome: 'not-writable', body: { reason: 'locked' } }, '没有改成：上层锁住了这一项'],
      [{ outcome: 'unknown' }, '不知道改没改成，以现在显示的为准'],
      [{ outcome: 'denied' }, '没有改成：没有权限，或登录已失效。'],
    ] as const) {
      const { open, choose, say } = await menu(read(setting()), changed)
      await open()
      await choose('只对这一段关上')
      expect(say).toHaveBeenCalledWith(words)
      cleanup()
    }
  })

  it('are not in the menu where there is none, or none that is on or off; unreadable ones are said to be', async () => {
    expect((await menu(read())).face()).toBeNull()
    cleanup()
    expect((await menu(read(setting({ valueSchema: schema('integer') })))).face()).toBeNull()
    cleanup()
    const { face } = await menu({ outcome: 'basis-unavailable' })
    expect(face()?.textContent).toBe('这一段的设置读不到：服务端暂时不能处理，稍后再试。')
  })
})
