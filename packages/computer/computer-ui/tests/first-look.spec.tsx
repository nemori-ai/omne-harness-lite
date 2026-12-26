// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { Looks } from '@omne-harness/ui-kit'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionDesktop, windowsHeard } from '../src/index.ts'
import { fakeClient, picture, SESSION, stubDecoder, TENANT, view } from './fixtures/client.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'

const settle = () =>
  act(async () => {
    for (let quiet = 0; quiet < 12; quiet += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('opens the first pictures only once the person is at omne, for the system may put a question before them; the later ones at once', async () => {
  stubAnimation()
  stubDecoder()
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  const drawn = async () => {
    const fake = fakeClient([view('w1')])
    const heard = windowsHeard(fake.client, TENANT)
    const props = { client: fake.client, tenant: TENANT, heard, session: SESSION }
    render(<SessionDesktop {...props} looks={new Looks()} />)
    await settle()
    return fake
  }
  const first = await drawn()
  expect(first.sights).toEqual([])
  expect(document.body.textContent).toContain('点一下 omne 的窗口')
  window.dispatchEvent(new Event('focus'))
  await settle()
  expect(first.sights).toHaveLength(1)
  first.sights[0]!.push(picture(1, 'avc1'))
  await settle()
  cleanup()
  expect((await drawn()).sights).toHaveLength(1)
})
