import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture, productOf } from './fixtures/files.ts'
import { runRaw, value } from './run-author.ts'

describe('Files publish', () => {
  it('stores the authorized version and returns a named immutable reference and link', async () => {
    const fixture = filesFixture({ '/work/report [one].md': '# Before\n' })
    fixture.stored.answer = put => succeed({ ...productOf(put), facts: { kind: 'file' } })
    const author = value(createFilesAuthor(filesConstruction()))
    const result = (await runRaw(
      author,
      'publish',
      { path: 'report [one].md' },
      { ...fixture.environment, directory: '/work' },
    )) as ToolResult<ToolMessageContentBlock>
    fixture.set('/work/report [one].md', '# After\n')
    expect(new TextDecoder().decode(fixture.puts[0]?.bytes)).toBe('# Before\n')
    expect(fixture.puts[0]?.mediaType).toBe('text/markdown')
    expect(result.content[1]).toMatchObject({
      kind: 'file',
      name: 'report [one].md',
      visibility: { toHuman: true, toModel: false },
      ref: productOf(fixture.puts[0]!).ref,
    })
    expect(result.content[0]).toMatchObject({
      kind: 'text',
      text: expect.stringContaining(
        `[report \\[one\\].md](#omne-file/${encodeURIComponent(productOf(fixture.puts[0]!).ref.digest)}/report%20%5Bone%5D.md)`,
      ),
    })
  })

  it('percent-encodes parentheses in links without changing the file name', async () => {
    const fixture = filesFixture({ '/report).md': 'report' })
    fixture.stored.answer = put => succeed({ ...productOf(put), facts: { kind: 'file' } })
    const result = (await runRaw(
      value(createFilesAuthor(filesConstruction())),
      'publish',
      { path: '/report).md' },
      fixture.environment,
    )) as ToolResult<ToolMessageContentBlock>
    expect(result.content[1]).toMatchObject({ name: 'report).md' })
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('/report%29.md)') })
  })

  it.each([
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ])('declares the standard MIME type for %s', async (extension, mediaType) => {
    const path = `/report.${extension}`
    const fixture = filesFixture({ [path]: new Uint8Array([80, 75, 3, 4]) })
    fixture.stored.answer = put => succeed({ ...productOf(put), facts: { kind: 'file' } })
    await runRaw(
      value(createFilesAuthor(filesConstruction())),
      'publish',
      { path },
      fixture.environment,
    )
    expect(fixture.puts[0]?.mediaType).toBe(mediaType)
  })

  it('fails the call, with its reason, for a file read in another version, oversized files, a missing path or a refused store', async () => {
    const fixture = filesFixture({ '/large.txt': '123456', '/report.exe': 'x', '/partial': 'ab' })
    const author = value(createFilesAuthor(filesConstruction({ publishMaxBytes: 5 })))
    const publish = (path: string, environment = fixture.environment) =>
      runRaw(author, 'publish', { path }, environment)
    await expect(publish('/large.txt')).rejects.toThrow(
      'publish did not run: "/large.txt" is 6 bytes, and at most 5 can be handed over. Sending it again will not help. Instead: publish something smaller; with Shell among your tools, compress or split it first.',
    )
    await expect(publish('/missing')).rejects.toThrow(
      'publish did not run: there is nothing at "/missing". Sending it again will not help. Instead: list its folder with Files list, or look for the name with Files find.',
    )
    expect(fixture.puts).toHaveLength(0)
    fixture.stored.answer = () => fail({ kind: 'invalid', reason: 'not a deliverable type' })
    await expect(publish('/report.exe')).rejects.toThrow(
      'publish did not run: "/report.exe" was not stored: not a deliverable type. Sending it again will not help.',
    )
    const partial = {
      ...fixture.environment,
      files: {
        ...fixture.environment.files,
        read: async () => ({
          kind: 'done' as const,
          requestId: 'partial',
          value: {
            bytes: new Uint8Array([1]),
            eof: false,
            nextOffsetBytes: 1,
            version: 'v',
            object: { token: 'x' },
            handle: { object: { token: 'x' }, generation: 'g' },
          },
        }),
      },
    }
    await expect(publish('/partial', partial)).rejects.toThrow(
      'publish did not run: "/partial" changed while it was read. Nothing was done; send the same call again.',
    )
    expect(fixture.puts).toHaveLength(1)
  })

  it('keeps storage uncertainty explicit and returns no file reference', async () => {
    const fixture = filesFixture({ '/report.txt': 'hello' })
    fixture.stored.answer = () =>
      fail({ kind: 'unknown', operation: 'media.put', reason: 'lost reply' })
    const author = value(createFilesAuthor(filesConstruction()))
    await expect(
      runRaw(author, 'publish', { path: '/report.txt' }, fixture.environment),
    ).rejects.toThrow(
      'publish: whether "/report.txt" was stored is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.',
    )
  })
})

it('preview uses publication custody and requests presentation without claiming the client displayed it', async () => {
  const fixture = filesFixture({ '/report.md': '# Preview' })
  fixture.stored.answer = put => succeed({ ...productOf(put), facts: { kind: 'file' } })
  const author = value(createFilesAuthor(filesConstruction()))
  const shown = (await runRaw(
    author,
    'preview',
    { path: '/report.md' },
    fixture.environment,
  )) as ToolResult<ToolMessageContentBlock>
  expect(fixture.puts).toHaveLength(1)
  expect(shown.content[1]).toMatchObject({
    kind: 'file',
    name: 'report.md',
    presentation: 'preview',
    visibility: { toHuman: true, toModel: false },
  })
  expect(shown.content[0]).toMatchObject({
    text: expect.stringContaining('Requested preview in the current session.'),
  })
  const published = (await runRaw(
    author,
    'publish',
    { path: '/report.md' },
    fixture.environment,
  )) as ToolResult<ToolMessageContentBlock>
  expect(published.content[1]).not.toHaveProperty('presentation')
})
