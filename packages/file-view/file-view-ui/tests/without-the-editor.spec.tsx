// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FileView } from '../src/view/file-view.tsx'
import { LivingFile } from './fixtures/living-file.ts'

vi.mock('../src/view/code-editor.ts', () => {
  throw new Error('the code of the editor cannot be had')
})
Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
afterEach(cleanup)

it('a side can be chosen where both changed the same lines, though the editor never comes', async () => {
  const living = await LivingFile.of('a.ts', 'one\ntwo\nthree\nfour\nfive\n')
  render(<FileView source={living.source()} />)
  const field = await waitFor(() => {
    const found = document.querySelector('textarea')
    expect(found).not.toBeNull()
    return found!
  })
  fireEvent.input(field, { target: { value: 'ONE\ntwo\nthree\nfour\nFIVE\n' } })
  await act(() => living.write('1\ntwo\nthree\nfour\n5\n', 'agent'))
  expect(await screen.findByText('agent 也改了第 1、5 行，选好再存')).not.toBeNull()
  expect(screen.queryByRole('group', { name: '两份' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect((await screen.findByRole('group', { name: '两份' })).textContent).toContain('ONE')
  fireEvent.click(screen.getByRole('button', { name: '用现在的' }))
  fireEvent.click(await screen.findByRole('button', { name: '去选' }))
  fireEvent.click(await screen.findByRole('button', { name: '用我的' }))
  await waitFor(() => expect(living.disk).toBe('1\ntwo\nthree\nfour\nFIVE\n'))
  expect(field.value).toBe('1\ntwo\nthree\nfour\nFIVE\n')
})

it('a line of a great many characters is in the plain field too once the editor is known not to come', async () => {
  const living = await LivingFile.of('a.log', 'x'.repeat(200_000))
  render(<FileView source={living.source()} />)
  await waitFor(() => expect(document.querySelector('textarea')?.value).toHaveLength(200_000))
})
