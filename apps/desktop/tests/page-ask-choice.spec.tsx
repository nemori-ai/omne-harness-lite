// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Popover, PopoverAnchor, PopoverContent } from '@omne-harness/ui-kit'
import { afterEach, describe, expect, it } from 'vitest'
import { PageAskChoice } from '../src/page/shell/page-ask.tsx'
import type { PageAsk } from '../src/page/shell/page-version.ts'

afterEach(cleanup)

const ask: PageAsk = {
  kind: 'ask',
  version: '0.2.0',
  note: '侧栏能放到右边',
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dccb1ccb620f235b8e6e38141249be189',
}

function choice(answers: readonly boolean[]) {
  const chose: string[] = []
  let chosen = 0
  const queue = [...answers]
  render(
    <PageAskChoice
      ask={ask}
      choose={async each => {
        chose.push(each)
        return queue.shift() ?? true
      }}
      chosen={() => void (chosen += 1)}
    />,
  )
  return { chose, chosen: () => chosen }
}

describe('the choice behind the told note that asks whether to switch the page', () => {
  it('shows the note, who published it, when, and the commit', () => {
    choice([])
    expect(screen.getByText('界面有新的一版')).toBeTruthy()
    expect(screen.getByText('侧栏能放到右边')).toBeTruthy()
    expect(screen.getByText('omne release')).toBeTruthy()
    expect(screen.getByText('2026-11-29 12:00')).toBeTruthy()
    expect(screen.getByText('b016c19dc')).toBeTruthy()
  })

  it.each([
    ['现在换', 'now'],
    ['空闲时换', 'later'],
  ] as const)(
    '%s hands the main process the choice %s, and the choice is put away',
    async (label, picked) => {
      const run = choice([true])
      fireEvent.click(screen.getByRole('button', { name: label }))
      await waitFor(() => expect(run.chosen()).toBe(1))
      expect(run.chose).toEqual([picked])
    },
  )

  it('a choice the main process did not take stays open and says so', async () => {
    const run = choice([false])
    fireEvent.click(screen.getByRole('button', { name: '现在换' }))
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('没有交给应用，再试一次'),
    )
    expect(run.chosen()).toBe(0)
  })
})

describe('the choice opened from the told note', () => {
  it('puts the focus on the first way to switch', async () => {
    render(
      <Popover open>
        <PopoverAnchor />
        <PopoverContent>
          <PageAskChoice ask={ask} choose={async () => true} chosen={() => undefined} />
        </PopoverContent>
      </Popover>,
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '现在换' })),
    )
  })
})
