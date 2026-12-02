// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { drbProtocol } from '@omne-harness/drb-protocol'
import type { RenderPointSink } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createDrbUiModule, type ObjectPickerSubject } from '../src/cordis.ts'
import { createDrbChoices } from '../src/model/choices.ts'
import { DrbObjectPicker } from '../src/view/object-picker.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { scriptedClient, type Script } from './fixtures/fake-client.ts'
import { startShell } from './fixtures/reference-shell.ts'
import { NAPPING, SPRING, TENANT, VIEW, drb } from './fixtures/samples.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
const UNTITLED = drb('drb_00000009', '')
const LISTED: Script = {
  list: () => ({ outcome: 'succeeded', body: { drbs: [SPRING, NAPPING, UNTITLED] } }),
  show: body =>
    body.drb === SPRING.id ? { outcome: 'succeeded', body: VIEW } : { outcome: 'unavailable' },
}

function drawn(picked: string | null, script: Script = LISTED) {
  const fake = scriptedClient(script)
  const picks: string[] = []
  const subject: ObjectPickerSubject = {
    tenant: TENANT,
    type: 'drb.operation',
    picked,
    pick: chosen => picks.push(chosen),
  }
  const { container } = render(
    <DrbObjectPicker choices={createDrbChoices(fake.client)} subject={subject} />,
  )
  return { fake, picks, container }
}

const rows = () =>
  screen.getAllByRole('radio').map(row => [row.textContent, row.getAttribute('aria-describedby')])

describe('the picker of the DRB whose notifications a person subscribes to', () => {
  it('lists the DRBs in use once it is opened, by title and identity, and hands back the one chosen', async () => {
    const { fake, picks } = drawn(null)
    await settle()
    expect(fake.sent).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '挑一份 DRB' }))
    await settle()
    expect(fake.sent).toEqual([
      { name: 'list', body: { tenant: expect.anything(), state: 'open', text: '', limit: 100 } },
    ])
    expect(rows().map(([text]) => text)).toEqual([
      `Spring${SPRING.id}`,
      `Nap${NAPPING.id}`,
      UNTITLED.id,
    ])
    expect(rows().map(([, described]) => described === null)).toEqual([false, false, true])
    fireEvent.click(screen.getByRole('radio', { name: 'Spring' }))
    await settle()
    expect(picks).toEqual([SPRING.id])
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('names the DRB picked by its title, and by its identity where the title cannot be read', async () => {
    const known = drawn(SPRING.id)
    expect(known.container.textContent).toBe('')
    await settle()
    expect(known.container.textContent).toBe('Spring')
    expect(known.fake.sent.map(each => [each.name, each.body.drb])).toEqual([['show', SPRING.id]])
    cleanup()
    const unread = drawn(NAPPING.id)
    await settle()
    expect(unread.container.textContent).toBe(NAPPING.id)
    expect(unread.picks).toEqual([])
  })

  it('says the list cannot be read, never that there is none; and says when none is in use', async () => {
    drawn(null, { list: () => ({ outcome: 'unavailable' }) })
    fireEvent.click(screen.getByRole('button', { name: '挑一份 DRB' }))
    await settle()
    expect(screen.getAllByRole('alert').map(node => node.textContent)).toEqual(['连不上服务。'])
    expect(screen.queryByText('还没有在用的 DRB。')).toBeNull()
    cleanup()
    drawn(null, { list: () => ({ outcome: 'succeeded', body: { drbs: [] } }) })
    fireEvent.click(screen.getByRole('button', { name: '挑一份 DRB' }))
    await settle()
    expect(screen.getAllByRole('status').map(node => node.textContent)).toEqual([
      '还没有在用的 DRB。',
    ])
    expect(screen.queryByRole('radio')).toBeNull()
  })
})

it('puts the picker under the source drb.drbs while drbs/v2 is served, when the assembly gives the point', async () => {
  const keys: string[] = []
  const objectPickers: RenderPointSink<ObjectPickerSubject> = {
    name: 'notification.object-picker',
    put: (_shell, key) => {
      keys.push(key)
      return () => undefined
    },
  }
  const { root } = await startShell()
  await serveProtocol(root, drbProtocol, scriptedClient(LISTED).client)
  await root.plugin(createDrbUiModule({ objectPickers }))
  expect(keys).toEqual(['drb.drbs'])
})
