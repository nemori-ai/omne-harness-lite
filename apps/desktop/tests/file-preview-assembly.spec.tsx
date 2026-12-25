// @vitest-environment happy-dom
import { createFileViewUiModule, fileViewerKey } from '@omne-harness/file-view-ui/cordis'
import { createMediaUiModule, mediaFileSourcesKey } from '@omne-harness/media-ui/cordis'
import { mediaProtocol } from '@omne-harness/media-protocol'
import { providedOn, serveProtocol, startShell } from '@omne-harness/shell-contract/testing'
import { cleanup, render, screen } from '@testing-library/react'
import { createHash } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'

afterEach(cleanup)

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const bytes = new TextEncoder().encode('# 周报\n\n本周交了两件。')

/** The media protocol of a server that answers `held` for any reference, two bytes a page. */
async function assembled(held: Uint8Array) {
  const { root, shell } = await startShell()
  await serveProtocol(root, mediaProtocol, {
    'read-media-page': async ({ offset }: { offset: number }) => ({
      outcome: 'succeeded',
      body: {
        part: held.subarray(offset, offset + 2),
        next: offset + 2 < held.byteLength ? offset + 2 : null,
        mediaType: 'text/markdown',
        bytes: held.byteLength,
      },
    }),
  })
  await root.plugin(createFileViewUiModule())
  await root.plugin(createMediaUiModule())
  const file = providedOn(shell, mediaFileSourcesKey)!.of({
    tenant: TENANT,
    content: {
      kind: 'file',
      name: '周报.md',
      ref: {
        storage: 'media',
        key: 'weekly',
        mediaType: 'text/markdown',
        bytes: String(bytes.byteLength),
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      },
    },
    delivered: true,
    openBeside: async () => ({ kind: 'opened' }),
  })!
  render(<>{providedOn(shell, fileViewerKey)!.draw(file)}</>)
}

it('a delivered file is seen as the media domain hands it: its name, where it is from, a way to keep it, and its content', async () => {
  await assembled(bytes)
  expect(await screen.findByRole('heading', { name: '周报' })).not.toBeNull()
  expect(screen.getByTitle('周报.md · 这次对话交付的')).not.toBeNull()
  expect(screen.getByRole('button', { name: '取回' })).not.toBeNull()
})

it('bytes that are not the version delivered are never drawn, though their type and their size are right', async () => {
  const other = bytes.slice()
  other[other.length - 1] = 0
  await assembled(other)
  expect(await screen.findByText('读取的文件与所选版本不符。')).not.toBeNull()
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getByRole('button', { name: '取回' })).not.toBeNull()
})
