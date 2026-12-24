// @vitest-environment happy-dom
import { providedOn, startShell } from '@omne-harness/shell-contract/testing'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createFileViewUiModule, fileViewerKey } from '../src/cordis.tsx'
import { memorySource } from './fixtures/memory-source.ts'

afterEach(cleanup)
const encode = (value: string) => new TextEncoder().encode(value)

it('the root entry exports the shell alone, and no Cordis binding', async () => {
  const root = (await import('@omne-harness/file-view-ui')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['FileView'])
})

it('the ./cordis entry exports the module factory, the key of the viewer, and the drafts kept in a database only', async () => {
  const cordis = (await import('@omne-harness/file-view-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'createFileViewUiModule',
    'databaseDrafts',
    'fileViewerKey',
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
