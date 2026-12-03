// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { createDrbUiModule, drbTarget } from '../src/cordis.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { scriptedClient, type Script } from './fixtures/fake-client.ts'
import { startShell } from './fixtures/reference-shell.ts'
import { RELEASED, RELEASED_VIEW, SPRING, TENANT, VIEW } from './fixtures/samples.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

beforeAll(stubAnimation)
afterEach(cleanup)

async function at(subject: string | undefined, script: Script) {
  const { root, shell } = await startShell()
  const fake = scriptedClient(script)
  await serveProtocol(root, drbProtocol, fake.client)
  await root.plugin(createDrbUiModule())
  const opening = subject === undefined ? { scope: TENANT } : { scope: TENANT, subject }
  const page = render(<>{shell.items('pages')[0]!.render(opening)}</>)
  await act(tick)
  await act(tick)
  return { fake, page }
}
const listed = (drbs: readonly object[]) => () => ({ outcome: 'succeeded', body: { drbs } })
const shown = (view: object) => () => ({ outcome: 'succeeded', body: view })

it('a jump to a DRB names the DRB page and that DRB', () => {
  expect(drbTarget(SPRING.id)).toEqual({ page: 'drbs', subject: SPRING.id })
})

it('the page opened on a DRB stops at that one without a click, in the list or not', async () => {
  const { fake } = await at(SPRING.id, { list: listed([]), show: shown(VIEW) })
  expect(fake.last('show')).toMatchObject({ drb: SPRING.id })
  expect(screen.getByRole('button', { name: '回到列表' })).toBeTruthy()
  expect(screen.getByText('春季活动的海报')).toBeTruthy()
})

it('a released one is opened among the released', async () => {
  const { fake } = await at(RELEASED.id, { list: listed([RELEASED]), show: shown(RELEASED_VIEW) })
  expect(fake.last('list')).toMatchObject({ state: 'released' })
  expect(screen.getByRole('button', { name: '已释放的' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: '回到列表' })).toBeTruthy()
})

it('one that is not there is said, and the list stays', async () => {
  const gone = { code: 'not-found', reason: 'no such DRB', next: 'list them' }
  await at('drb_gone', {
    list: listed([SPRING]),
    show: () => ({ outcome: 'not-found', body: gone }),
  })
  expect(screen.getByText('找不到这份 DRB：它不在，或已删除。')).toBeTruthy()
  expect(screen.getByRole('button', { name: /Spring/ })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '回到列表' })).toBeNull()
})

it('opened on nothing it reads no DRB until one is picked', async () => {
  const { fake } = await at(undefined, { list: listed([SPRING]) })
  expect(fake.sent.map(each => each.name)).toEqual(['list'])
})
