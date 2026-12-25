// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { FileSource } from '@omne-harness/file-view-contract'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ElsewhereAsk } from '../src/model/elsewhere-ask.ts'
import { SaveNames } from '../src/model/save-names.ts'
import type { Written } from '../src/model/write-ends.ts'
import { ElsewherePanel } from '../src/view/elsewhere-panel.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { tenant } from './fixtures/fake-files.ts'

beforeEach(stubAnimation)
afterEach(cleanup)

const shop = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const docs = { at: { tenant, workspace: 'wsp_2', instance: 'wsi_2' }, label: 'docs-site' }
const path = () => screen.getByRole<HTMLInputElement>('textbox', { name: '存在哪个路径' })
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getByRole('button', { name })))

async function asked(end: Written, choices = [docs]) {
  const put = vi.fn(async () => end)
  const source = { identity: 'new' } as FileSource
  const ask = new ElsewhereAsk({
    writes: { names: new SaveNames(() => 1), put, fate: async () => ({ kind: 'never-seen' }) },
    choices: async () => choices,
    opened: async () => source,
  })
  render(<ElsewherePanel ask={ask} />)
  expect(screen.queryByRole('form')).toBeNull()
  let answer = ask.ask({ at: shop, path: 'src/cart.ts' }, 'shop', 'mine')
  await act(async () => undefined)
  return { put, source, answer }
}

it('begins with where the file was, its name chosen, so that typing gives it another', async () => {
  const { put, source, answer } = await asked({
    kind: 'written',
    version: 'v',
    overwritten: null,
    leftover: null,
  })
  expect([path().value, document.activeElement]).toEqual(['src/cart.ts', path()])
  expect([path().selectionStart, path().selectionEnd]).toEqual([4, 11])
  expect(screen.getByRole('combobox', { name: '哪个工作区' }).textContent).toBe('shop')
  fireEvent.change(path(), { target: { value: ' src/new.ts ' } })
  await press('存在这里')
  expect(put).toHaveBeenCalledWith(
    { at: shop, path: 'src/new.ts' },
    expect.any(String),
    'mine',
    null,
  )
  expect(await answer).toEqual({ kind: 'saved', source, version: 'v' })
  expect(screen.queryByRole('form')).toBeNull()
})

it('says beside the path why it was not put there, and Escape gives it up', async () => {
  const { answer } = await asked({ kind: 'conflict', version: null, overwritten: null }, [])
  expect(screen.queryByRole('combobox')).toBeNull()
  await press('存在这里')
  expect(screen.getByRole('status').textContent).toBe('src/cart.ts 已经有了，换个名字')
  expect(path().getAttribute('aria-invalid')).toBe('true')
  fireEvent.change(path(), { target: { value: 'src/new.ts' } })
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.keyDown(path(), { key: 'Escape' })
  expect(await answer).toEqual({ kind: 'cancelled' })
  await act(async () => undefined)
  expect(screen.queryByRole('form')).toBeNull()
})
