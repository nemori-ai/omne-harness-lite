// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { State } from '../src/model/session-machine.ts'
import { useOpenHistory } from '../src/view/open-history.ts'

afterEach(cleanup)

function Probe({ state }: { state: State }) {
  const { entries, loaded } = useOpenHistory(state)
  return <p data-testid="history">{`${entries.length}|${String(loaded)}`}</p>
}

const open = (readThrough: string | null) =>
  ({
    kind: 'open',
    content: { entries: [{ entryId: '1' }, { entryId: '2' }], readThrough },
  }) as unknown as State

it('has the entries of the open session, and counts its history read once it was read through', () => {
  render(<Probe state={open(null)} />)
  expect(screen.getByTestId('history').textContent).toBe('2|false')
  cleanup()
  render(<Probe state={open('7')} />)
  expect(screen.getByTestId('history').textContent).toBe('2|true')
  cleanup()
  render(<Probe state={{ kind: 'closed' } as unknown as State} />)
  expect(screen.getByTestId('history').textContent).toBe('0|false')
})
