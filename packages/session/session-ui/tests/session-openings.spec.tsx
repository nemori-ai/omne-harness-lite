// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SessionOwnSettings } from '../src/model/session-own-settings.ts'
import { SessionOpenings } from '../src/view/session-openings.tsx'

// happy-dom leaves the finish of an animation that is cancelled as a rejection nobody handles; a browser does not.
beforeAll(() => {
  Object.assign(Element.prototype, { animate: () => ({ cancel: () => undefined }) })
})
afterEach(cleanup)

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const NAME = { providerId: 'deep-research', definitionId: 'report', item: 'web-page' }
const COSTS = '报告会做成网页，花钱更多。'
const flip = (value: boolean) => ({
  kind: 'set' as const,
  value: { kind: 'boolean' as const, value },
})

/** One switch as the server holds it: what is set for the session goes before what is set for the tenant. */
async function opened(
  given: Readonly<{ tenant?: boolean; locked?: boolean; opening?: null; general?: null }> = {},
  refuse?: string,
) {
  let [tenant, own] = [given.tenant ?? true, undefined as boolean | undefined]
  const list = async () => ({
    outcome: 'succeeded',
    body: {
      settings: [
        {
          setting: NAME,
          title: '网页报告',
          purpose: '',
          appliesAt: '',
          consequence: null,
          valueSchema: {
            kind: 'object',
            entries: [{ key: 'type', value: { kind: 'string', value: 'boolean' } }],
          },
          own: own === undefined ? { kind: 'unset' } : flip(own),
          outer: flip(tenant),
          effective: { value: flip(own ?? tenant), source: 'tenant' },
          locked: given.locked === true,
          ...(given.opening === null ? {} : { opening: COSTS }),
        },
      ],
    },
  })
  const change = async ({ value }: { value: { value?: { value: boolean } } }) => {
    if (refuse !== undefined) return { outcome: refuse }
    own = value.value?.value
    return { outcome: 'succeeded', body: {} }
  }
  const setAll = vi.fn(async (_tenant: string, _name: object, value: { value: boolean }) => {
    if (refuse !== undefined) return refuse
    tenant = value.value
    return null
  })
  const client = { 'list-session-settings': list, 'set-session-setting': change }
  const general = given.general === null ? undefined : { set: setAll }
  await act(async () => {
    render(
      <SessionOpenings
        store={new SessionOwnSettings(client as never)}
        general={{ get: () => general, subscribe: () => () => undefined }}
        tenant={TENANT}
        session="s-1"
      />,
    )
  })
  return {
    now: () => ({ tenant, own }),
    ways: () => screen.queryAllByRole('button').map(each => each.textContent),
    press: (name: string) =>
      act(async () => void fireEvent.click(screen.getByRole('button', { name }))),
  }
}

describe('what is told where a session begins', () => {
  it('turns it off for this session alone, and back to what holds everywhere', async () => {
    const page = await opened()
    expect(screen.getByText(COSTS)).toBeTruthy()
    expect(page.ways()).toEqual(['这段对话关上', '全部对话都关上'])
    await page.press('这段对话关上')
    expect(page.now()).toEqual({ tenant: true, own: false })
    expect(screen.queryByText(COSTS)).toBeNull()
    expect(screen.getByText('在这段对话里关上了。')).toBeTruthy()
    await page.press('再打开')
    expect(page.now()).toEqual({ tenant: true, own: undefined })
    expect(screen.getByText(COSTS)).toBeTruthy()
  })

  it('turns it off for every session, and on again', async () => {
    const page = await opened()
    await page.press('全部对话都关上')
    expect(page.now()).toEqual({ tenant: false, own: undefined })
    expect(screen.getByText(/全部对话里都关上了/u)).toBeTruthy()
    await page.press('再打开')
    expect(page.now()).toEqual({ tenant: true, own: undefined })
  })

  it('says nothing of a switch that was off before, and none of one that has nothing to tell', async () => {
    await opened({ tenant: false })
    expect(document.body.textContent).toBe('')
    cleanup()
    await opened({ opening: null })
    expect(document.body.textContent).toBe('')
  })

  it('offers no way where an upper layer locks it, and only this session where nothing sets it for all', async () => {
    expect((await opened({ locked: true })).ways()).toEqual([])
    expect(screen.getByText(COSTS)).toBeTruthy()
    cleanup()
    expect((await opened({ general: null })).ways()).toEqual(['这段对话关上'])
  })

  it.each(['这段对话关上', '全部对话都关上'])('says so when it was not changed: %s', async way => {
    const page = await opened({}, 'denied')
    await page.press(way)
    expect(screen.getByRole('alert').textContent).toContain('没有改成：')
    expect(screen.getByText(COSTS)).toBeTruthy()
    expect(page.now()).toEqual({ tenant: true, own: undefined })
  })
})
