// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@omne-harness/ui-kit'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SessionDenials } from '../src/model/session-denials.ts'
import { Denials } from '../src/view/session-denials.tsx'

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
const GATE = { capabilityId: 'tool.Shell', enforcementKey: 'tool.run' }
const read = (...denials: readonly object[]) => ({ outcome: 'succeeded', body: { denials } })

async function menu(answer: unknown, lifted: unknown = { outcome: 'succeeded', body: {} }) {
  const lift = vi.fn(async (_body: unknown) => lifted)
  const client = { 'list-session-denials': async () => answer, 'lift-session-denial': lift }
  const say = vi.fn()
  await act(async () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>更多</DropdownMenuTrigger>
        <DropdownMenuContent>
          <Denials
            store={new SessionDenials(client as never)}
            tenant={TENANT}
            session="s-1"
            say={say}
          />
        </DropdownMenuContent>
      </DropdownMenu>,
    )
  })
  const items = () => screen.queryAllByRole('menuitem').map(({ textContent }) => textContent)
  const pick = async (name: RegExp, at = 0) => {
    await act(async () =>
      fireEvent.keyDown(screen.getAllByRole('menuitem')[at]!, { key: 'ArrowRight' }),
    )
    await act(async () => fireEvent.click(screen.getByRole('menuitemradio', { name })))
  }
  return { lift, say, items, pick }
}

describe('what is prohibited for one session, in its menu', () => {
  it('names each, with the target it covers, and takes back the one picked', async () => {
    const site = { ...GATE, title: 'Browser：在页面上动作', target: 'https://a.test' }
    const { items, pick, lift, say } = await menu(read({ ...GATE, title: 'Shell：执行' }, site))
    expect(items()).toEqual([
      'Shell：执行这一段禁止',
      'Browser：在页面上动作（https://a.test）这一段禁止',
    ])
    await pick(/^改回来/u, 1)
    expect(lift).toHaveBeenCalledTimes(1)
    expect(lift).toHaveBeenCalledWith(
      expect.objectContaining({ session: 's-1', ...GATE, target: 'https://a.test' }),
    )
    expect(lift.mock.calls[0]?.[0]).not.toHaveProperty('title')
    expect(say).not.toHaveBeenCalled()
  })

  it('leaves it as it is when what holds is picked again', async () => {
    const { pick, lift } = await menu(read({ ...GATE, title: 'Shell：执行' }))
    await pick(/^这段对话里禁止/u)
    expect(lift).not.toHaveBeenCalled()
  })

  it.each([
    [{ outcome: 'conflict', body: {} }, '再点一次'],
    [{ outcome: 'not-found', body: {} }, '已经改回了'],
    [{ outcome: 'unknown' }, '不知道改没改回'],
    [{ outcome: 'denied' }, '没有改回：'],
  ])('says why it was not taken back: %j', async (answer, words) => {
    const { pick, say } = await menu(read({ ...GATE, title: 'Shell：执行' }), answer)
    await pick(/^改回来/u)
    expect(say).toHaveBeenCalledWith(expect.stringContaining(words))
  })

  it('adds nothing to the menu when nothing is prohibited, and says so when it cannot be read', async () => {
    expect((await menu(read())).items()).toEqual([])
    cleanup()
    expect((await menu({ outcome: 'basis-unavailable' })).items().join('')).toContain('读不到')
  })
})
