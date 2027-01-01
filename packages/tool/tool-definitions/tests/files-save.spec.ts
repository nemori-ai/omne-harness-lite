import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { digestOf, filesConstruction, filesFixture } from './fixtures/files.ts'
import { run, runForProgram, value } from './run-author.ts'

const ref = {
  storage: 'local',
  key: 'k-1',
  mediaType: 'video/mp4',
  bytes: '4',
  digest: 'sha256:clip',
}
const save = (fixture: ReturnType<typeof filesFixture>, args: object) =>
  run(value(createFilesAuthor(filesConstruction())), 'save', args, {
    ...fixture.environment,
    directory: '/work',
  })

describe('Files save', () => {
  it('writes the original bytes of a reference this tenant keeps to the path, and says what it wrote', async () => {
    const fixture = filesFixture()
    const bytes = new Uint8Array([0, 1, 2, 255])
    fixture.originals.set(ref.digest, succeed({ mediaType: 'video/mp4', bytes }))
    const text = await save(fixture, { path: 'shots/s1.mp4', ref, mode: 'create', parents: true })
    expect(text).toContain('path="shots/s1.mp4"')
    expect(text).toContain('media_type=video/mp4 bytes=4')
    expect(fixture.mkdirs).toEqual([{ path: '/work/shots', parents: true }])
    expect(fixture.writes.map(({ path }) => path)).toEqual(['/work/shots/s1.mp4'])
    expect([
      ...(await fixture.environment.files
        .read({ path: '/work/shots/s1.mp4' })
        .then(read => (read.kind === 'done' ? read.value.bytes : new Uint8Array()))),
    ]).toEqual([0, 1, 2, 255])
  })

  it.each([
    [
      { kind: 'invalid' as const, reason: 'the reference is not a medium of this tenant' },
      'save did not run: nothing is kept under this reference. Sending it again will not help. Instead: copy the reference whole from the receipt that gave it, digest included, or open the file by its path.',
    ],
    [
      {
        kind: 'unavailable' as const,
        operation: 'media.read',
        reason: 'its bytes cannot be read yet',
      },
      'save broke inside: the medium could not be read: its bytes cannot be read yet. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      { kind: 'too-large' as const, reason: 'the original is over what media reads in one piece' },
      'save did not run: the medium is too large: the original is over what media reads in one piece. Sending it again will not help.',
    ],
  ])('says why media gave no bytes and writes nothing: %o', async (failure, told) => {
    const fixture = filesFixture()
    fixture.originals.set(ref.digest, fail(failure))
    const text = await save(fixture, { path: 'a.mp4', ref, mode: 'create', parents: true })
    expect(text).toBe(told)
    expect(fixture.writes).toEqual([])
    expect(fixture.mkdirs).toEqual([])
  })

  it('saves nothing by a reference in a sealed place, and asks no media for it', async () => {
    const fixture = filesFixture()
    const bytes = new Uint8Array([1])
    fixture.originals.set(ref.digest, succeed({ mediaType: 'video/mp4', bytes }))
    const sealed = { ...fixture, environment: { ...fixture.environment, sealed: true as const } }
    const text = await save(sealed, { path: 'a.mp4', ref, mode: 'create', parents: true })
    expect(text).toContain('save did not run: this conversation answers other people')
    expect([fixture.writes, fixture.mkdirs]).toEqual([[], []])
  })

  it('gives a program the version it wrote, the effect, the media type and the byte count', async () => {
    const fixture = filesFixture()
    fixture.originals.set(
      ref.digest,
      succeed({ mediaType: 'video/mp4', bytes: new Uint8Array([9, 9, 9]) }),
    )
    const answer = await runForProgram(
      value(createFilesAuthor(filesConstruction())),
      'save',
      { path: 'a.mp4', ref, mode: 'create' },
      { ...fixture.environment, directory: '/work' },
    )
    expect(answer.data).toEqual({
      version: '1',
      effect: 'unreported',
      media_type: 'video/mp4',
      bytes: 3,
    })
  })

  it('writes nothing when the parent directory cannot be made, and says why', async () => {
    const fixture = filesFixture()
    fixture.originals.set(
      ref.digest,
      succeed({ mediaType: 'video/mp4', bytes: new Uint8Array([7]) }),
    )
    const text = await save(fixture, { path: 'refused/a.mp4', ref, mode: 'create', parents: true })
    expect(text).toBe(
      'save did not run: "refused" (/work/refused) is a symbolic link or a special file, which Files does not follow. Sending it again will not help. Instead: use the path the link leads to; with Shell among your tools, it can show that path.',
    )
    expect(fixture.writes).toEqual([])
  })

  it('creates or replaces as the caller says, like write: a new file is not replaced and an old one is not created', async () => {
    const fixture = filesFixture()
    fixture.originals.set(
      ref.digest,
      succeed({ mediaType: 'video/mp4', bytes: new Uint8Array([7]) }),
    )
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'replace' })).toBe(
      'save did not run: there is nothing at "a.mp4" (/work/a.mp4). Sending it again will not help. Instead: list its folder with Files list, or look for the name with Files find.',
    )
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'create' })).toContain('bytes=1')
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'create' })).toBe(
      'save changed nothing: "a.mp4" (/work/a.mp4) already exists; mode "replace" writes over it. Now: a file of 1 bytes is there, version "1". Read it again with Files info, then decide.',
    )
    const refused = await save(fixture, { path: 'a.mp4', ref, mode: 'replace' })
    expect(refused).toContain(
      'save changed nothing: there is no record here that this session has read',
    )
    expect(refused).toContain('send the call again with expected_version="1"')
    const knowingly = { path: 'a.mp4', ref, mode: 'replace', expected_version: '1' }
    expect(await save(fixture, knowingly)).toContain('bytes=1')
    expect(fixture.writes.at(-1)).toMatchObject({ digest: digestOf(new Uint8Array([7])) })
  })

  it('takes a reference only with every one of its five fields', async () => {
    const fixture = filesFixture()
    const { digest: _digest, ...partial } = ref
    await expect(save(fixture, { path: 'a.mp4', ref: partial, mode: 'create' })).resolves.toBe(
      'save did not run: one thing to correct. ref.digest: it is missing; it takes text in quotes.',
    )
    expect(fixture.writes).toEqual([])
  })
})
