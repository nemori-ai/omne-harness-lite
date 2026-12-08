import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { createFilesAuthor } from '@omne-harness/tool-definitions'
import { filesConstruction, filesFixture } from './fixtures/files.ts'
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
    { kind: 'invalid' as const, reason: 'the reference is not a medium of this tenant' },
    {
      kind: 'unavailable' as const,
      operation: 'media.read',
      reason: 'its bytes cannot be read yet',
    },
    { kind: 'too-large' as const, reason: 'the original is over what media reads in one piece' },
  ])('refuses with the reason media gave and writes nothing: $reason', async failure => {
    const fixture = filesFixture()
    fixture.originals.set(ref.digest, fail(failure))
    const text = await save(fixture, { path: 'a.mp4', ref, mode: 'create', parents: true })
    expect(text).toBe(`rejected path="a.mp4" resolved_path="/work/a.mp4" reason=${failure.reason}`)
    expect(fixture.writes).toEqual([])
    expect(fixture.mkdirs).toEqual([])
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
    expect(text).toContain('rejected')
    expect(text).toContain('reason=unsupported')
    expect(fixture.writes).toEqual([])
  })

  it('creates or replaces as the caller says, like write: a new file is not replaced and an old one is not created', async () => {
    const fixture = filesFixture()
    fixture.originals.set(
      ref.digest,
      succeed({ mediaType: 'video/mp4', bytes: new Uint8Array([7]) }),
    )
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'replace' })).toContain(
      'reason=unavailable',
    )
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'create' })).toContain('bytes=1')
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'create' })).toContain('reason=conflict')
    expect(await save(fixture, { path: 'a.mp4', ref, mode: 'replace' })).toContain('bytes=1')
  })

  it('takes a reference only with every one of its five fields', async () => {
    const fixture = filesFixture()
    const { digest: _digest, ...partial } = ref
    await expect(save(fixture, { path: 'a.mp4', ref: partial, mode: 'create' })).rejects.toThrow()
    expect(fixture.writes).toEqual([])
  })
})
