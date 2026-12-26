// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FileView } from '../src/view/file-view.tsx'
import { LivingFile } from './fixtures/living-file.ts'

vi.mock('../src/view/code-editor.ts', () => ({
  openCode: (parent: HTMLElement) => {
    parent.append(document.createElement('hr'))
    throw new Error('the browser has no such thing')
  },
}))
Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
afterEach(cleanup)

it.each([
  ['a line of a great many characters', 'x'.repeat(200_000)],
  ['a few words', 'one\n'],
])(
  '%s stands in the plain field, and is typed in, when the editor throws as it opens',
  async (_, words) => {
    const living = await LivingFile.of('a.log', words)
    render(<FileView source={living.source()} />)
    const field = await waitFor(() => {
      const found = document.querySelector('textarea')
      if (found === null) throw new Error('no field yet')
      return found
    })
    expect(field.value).toBe(words)
    await waitFor(() => expect(document.querySelector('hr')).toBeNull())
    fireEvent.input(field, { target: { value: 'mine' } })
    expect(field.value).toBe('mine')
  },
)
