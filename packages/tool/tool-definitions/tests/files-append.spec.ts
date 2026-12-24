import { describe, expect, it } from 'vitest'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { filesFixture } from './fixtures/files.ts'
import { run, runRaw, value } from './run-author.ts'

const PIECES = ['a', ' ', '\n', '中', '😀', 'line of text\n', '"', 'é']

function segmentsOf(seed: number): string[] {
  let state = seed
  const next = (n: number) => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state % n
  }
  return Array.from({ length: 1 + next(6) }, () =>
    Array.from({ length: next(40) }, () => PIECES[next(PIECES.length)]).join(''),
  )
}

const append = (fixture: ReturnType<typeof filesFixture>, text: string, extra = {}) =>
  run(
    value(createFilesAuthor(fixture.config)),
    'write',
    { path: '/report.md', text, mode: 'append', ...extra },
    fixture.environment,
  )

/** The same fixture, with `between` run after the first read of the call and before its write. */
function interleaved(
  fixture: ReturnType<typeof filesFixture>,
  between: (environment: FilesAuthorEnvironment) => Promise<unknown>,
): FilesAuthorEnvironment {
  let done = false
  const files = fixture.environment.files
  return {
    ...fixture.environment,
    files: {
      ...files,
      read: async input => {
        const result = await files.read(input)
        if (!done) {
          done = true
          await between(fixture.environment)
        }
        return result
      },
    },
  }
}

describe('Files write in append mode', () => {
  it('reads back as the parts joined in order, whatever the parts are', async () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const fixture = filesFixture()
      const parts = segmentsOf(seed)
      let total = 0
      for (const part of parts) {
        total += Buffer.byteLength(part)
        expect(await append(fixture, part)).toContain(`bytes=${String(total)}`)
      }
      expect(fixture.text('/report.md')).toBe(parts.join(''))
    }
  })

  it('reads a file longer than one page to its end before it appends', async () => {
    const before = `${'x'.repeat(1024 * 1024)}${'中'.repeat(600_000)}`
    const fixture = filesFixture({ '/report.md': before })
    await append(fixture, 'the end\n')
    expect(fixture.text('/report.md')).toBe(`${before}the end\n`)
  })

  it('writes nothing when another writer changed the file between the read and the write', async () => {
    const fixture = filesFixture({ '/report.md': 'start\n' })
    const environment = interleaved(fixture, async files =>
      files.files.write({
        path: '/report.md',
        bytes: new TextEncoder().encode('start\nfrom another writer\n'),
        mode: 'replace',
      }),
    )
    const answer = await run(
      value(createFilesAuthor(fixture.config)),
      'write',
      { path: '/report.md', text: 'mine\n', mode: 'append' },
      environment,
    )
    expect(answer).toBe(
      'write changed nothing: "/report.md" changed meanwhile. Now: a file of 26 bytes is there, version "2". Read it again with Files info, then decide.',
    )
    expect(fixture.text('/report.md')).toBe('start\nfrom another writer\n')
  })

  it('writes nothing when the file moves to another version between two pages of the read', async () => {
    const before = 'y'.repeat(1024 * 1024 + 10)
    const fixture = filesFixture({ '/report.md': before })
    const environment = interleaved(fixture, async files =>
      files.files.write({
        path: '/report.md',
        bytes: new TextEncoder().encode(before),
        mode: 'replace',
      }),
    )
    const answer = await run(
      value(createFilesAuthor(fixture.config)),
      'write',
      { path: '/report.md', text: 'tail', mode: 'append' },
      environment,
    )
    expect(answer).toBe(
      'write changed nothing: "/report.md" changed between the read and the write. Read it again with Files read, then decide.',
    )
    expect(fixture.text('/report.md')).toBe(before)
  })

  it('writes nothing to a missing file when the call names a version it expects', async () => {
    const fixture = filesFixture()
    expect(await append(fixture, 'first', { expected_version: '3' })).toBe(
      'write changed nothing: "/report.md" is not there, so it has no version "3". Now: nothing is there; append without expected_version makes the file. Read it again with Files info, then decide.',
    )
    expect(fixture.writes).toEqual([])
  })

  it('appends on the version the call names, and refuses when the file is at another', async () => {
    const fixture = filesFixture({ '/report.md': 'a' })
    expect(await append(fixture, 'b', { expected_version: '1' })).toContain('bytes=2')
    expect(await append(fixture, 'c', { expected_version: '1' })).toBe(
      'write changed nothing: "/report.md" is not at version "1" any more. Now: a file of 2 bytes is there, version "2". Read it again with Files info, then decide.',
    )
    expect(fixture.text('/report.md')).toBe('ab')
  })

  it('answers a program the version and the total bytes', async () => {
    const fixture = filesFixture({ '/report.md': 'ab' })
    const answer = (await runRaw(
      value(createFilesAuthor(fixture.config)),
      'write',
      { path: '/report.md', text: 'cd', mode: 'append' },
      fixture.environment,
      undefined,
      true,
    )) as { data?: unknown }
    expect(answer.data).toMatchObject({ version: '2', bytes: 4 })
  })

  it('is no mode of save', async () => {
    const fixture = filesFixture()
    await expect(
      run(
        value(createFilesAuthor(fixture.config)),
        'save',
        {
          path: '/x.bin',
          mode: 'append',
          ref: {
            storage: 'media',
            key: 'k',
            mediaType: 'image/png',
            bytes: '1',
            digest: `sha256:${'a'.repeat(64)}`,
          },
        },
        fixture.environment,
      ),
    ).resolves.toBe(
      'save did not run: one thing to correct. mode: it takes one of "create", "replace"; you gave "append".',
    )
  })
})
