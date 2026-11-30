// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { NotificationSessionListing, NotificationSessionPicker } from '../src/cordis.ts'
import type { ObjectPickerSubject } from '../src/points.ts'
import { SessionObjectPicker } from '../src/view/session-object-picker.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const LISTED: NotificationSessionListing = {
  kind: 'listed',
  sessions: [
    { session: 'ses_1', label: '写日报的' },
    { session: 'ses_2', label: '盯部署的' },
  ],
}

function drawn(listing: NotificationSessionListing | undefined, picked: string | null) {
  const asked: string[] = []
  const picks: string[] = []
  const picker: NotificationSessionPicker | undefined =
    listing === undefined
      ? undefined
      : {
          list: async tenant => {
            asked.push(tenant)
            return listing
          },
        }
  const subject: ObjectPickerSubject = {
    tenant: 'tenant-text',
    type: 'post',
    picked,
    pick: session => picks.push(session),
  }
  const sessions = { get: () => picker, subscribe: () => () => undefined }
  const { container } = render(<SessionObjectPicker sessions={sessions} subject={subject} />)
  return { asked, picks, container }
}

describe('the picker of the session whose posts a person subscribes to', () => {
  it('lists the sessions of the tenant only once it is opened, and hands back the one chosen', async () => {
    const { asked, picks } = drawn(LISTED, null)
    await settle()
    expect(asked).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: '只订一个会话写的' }))
    await settle()

    expect(asked).toEqual(['tenant-text'])
    expect(screen.getAllByRole('radio').map(row => row.textContent)).toEqual([
      '写日报的',
      '盯部署的',
    ])
    fireEvent.click(screen.getByRole('radio', { name: '盯部署的' }))
    await settle()
    expect(picks).toEqual(['ses_2'])
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('names the session picked, by its id until the list answers and when the list does not have it', async () => {
    const known = drawn(LISTED, 'ses_1')
    expect(known.container.textContent).toBe('ses_1')
    await settle()
    expect(known.container.textContent).toBe('写日报的')
    cleanup()
    const gone = drawn(LISTED, 'ses_9')
    await settle()
    expect(gone.container.textContent).toBe('ses_9')
    expect(gone.picks).toEqual([])
  })

  it('says why when the list cannot be read', async () => {
    drawn({ kind: 'unavailable', reason: '连不上服务端，读不到会话。' }, null)
    fireEvent.click(screen.getByRole('button', { name: '只订一个会话写的' }))
    await settle()
    expect(screen.getByText('连不上服务端，读不到会话。')).toBeTruthy()
  })

  it('without the session interface it draws no way to pick, and names a picked session by its id', async () => {
    expect(drawn(undefined, null).container.textContent).toBe('')
    cleanup()
    expect(drawn(undefined, 'ses_1').container.textContent).toBe('ses_1')
  })
})
