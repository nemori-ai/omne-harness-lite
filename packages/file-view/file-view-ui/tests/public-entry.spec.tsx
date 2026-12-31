// @vitest-environment happy-dom
import { providedOn, startShell } from '@omne-harness/shell-contract/testing'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createFileViewUiModule, fileViewerKey, type DeviceDrafts } from '../src/cordis.tsx'
import { LivingFile } from './fixtures/living-file.ts'
import { memorySource } from './fixtures/memory-source.ts'

const rootEntry = await import('@omne-harness/file-view-ui')
const cordisEntry = await import('@omne-harness/file-view-ui/cordis')

Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
afterEach(cleanup)
const encode = (value: string) => new TextEncoder().encode(value)

it('the root entry exports the shell alone, and no Cordis binding', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['FileView'])
})

it('the ./cordis entry exports the module factory, the key of the viewer, the drafts kept in a database and the point of the views only', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'createFileViewUiModule',
    'databaseDrafts',
    'fileViewerKey',
    'fileViews',
  ])
})

it('the viewer draws any source with what the host lends, starts over for another one, and goes with the module', async () => {
  const { shell, root } = await startShell()
  const printDocument = async () => ({ kind: 'cancelled' }) as const
  const module = root.plugin(createFileViewUiModule({ printDocument, maxBytes: 20 }))
  await module
  const viewer = () => providedOn(shell, fileViewerKey)
  const draw = (name: string, text: string) =>
    viewer()!.draw({ source: memorySource(name, 'text/markdown', encode(text)) })
  const view = render(<>{draw('a.md', '第一份')}</>)
  expect(await screen.findByText('第一份')).not.toBeNull()
  expect(screen.getByRole('button', { name: '导出 PDF' })).not.toBeNull()
  view.rerender(<>{draw('b.md', '第二份')}</>)
  expect(screen.queryByText('第一份')).toBeNull()
  expect(await screen.findByText('第二份')).not.toBeNull()
  view.rerender(<>{draw('c.md', '比二十个字节长得多的一份')}</>)
  expect(await screen.findByText(/超过预览的上限 20 B/)).not.toBeNull()
  await module.dispose()
  expect(viewer()).toBeUndefined()
})

/** A device that takes what it is given only once it is told how that ends. */
function slowDevice() {
  const ends: ((isTaken: boolean) => void)[] = []
  const drafts: DeviceDrafts = {
    read: async () => undefined,
    writeAll: () =>
      new Promise((resolve, reject) =>
        ends.push(isTaken => (isTaken ? resolve() : reject(new Error('full')))),
      ),
    identities: async () => [],
  }
  const end = (isTaken: boolean) => act(async () => ends.shift()?.(isTaken))
  return { drafts, end }
}
const isHeld = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

async function typedIn(
  drafts: DeviceDrafts,
  leaving?: (kept: () => Promise<boolean>) => () => void,
) {
  const { shell, root } = await startShell()
  shell.tenant = 'ann'
  const module = root.plugin(createFileViewUiModule({ drafts, ...(leaving && { leaving }) }))
  await module
  const living = await LivingFile.of('a.txt', 'one\n')
  const view = render(<>{providedOn(shell, fileViewerKey)!.draw({ source: living.source() })}</>)
  const type = (value: string) =>
    fireEvent.input(document.querySelector('textarea')!, { target: { value } })
  await screen.findByRole('textbox')
  return { shell, view, type, stop: () => module.dispose() }
}

it('the window stays while the device is still taking what was typed, and until it has the last of it', async () => {
  const { drafts, end } = slowDevice()
  const { type, stop } = await typedIn(drafts)
  expect(isHeld()).toBe(false)
  type('mine\n')
  expect(isHeld()).toBe(true)
  type('mine too\n')
  await end(true)
  expect(isHeld()).toBe(true)
  await end(true)
  expect(isHeld()).toBe(false)
  await stop()
})

it('the window stays for a draft that is only in it, whoever signed in since', async () => {
  const { drafts, end } = slowDevice()
  const { shell, view, type, stop } = await typedIn(drafts)
  type('mine\n')
  await end(false)
  view.unmount()
  shell.tenant = 'ben'
  expect(providedOn(shell, fileViewerKey)!.drafts.read().size).toBe(0)
  expect(isHeld()).toBe(true)
  await stop()
  expect(isHeld()).toBe(false)
})
