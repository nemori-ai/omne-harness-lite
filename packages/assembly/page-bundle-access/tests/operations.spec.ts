import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createPageBundleContribution } from '@omne-harness/page-bundle-access'
import { parseInstant } from '@omne-harness/utc-instant'
import { bundle, KEY, publisher, RELEASE, scratch, sha256 } from './fixtures/bundles.ts'

type Sources = Readonly<{ shipped: string; named: readonly string[] }>

function served(sources: Sources, keys: readonly string[] = [KEY.publicKey]) {
  const warned: string[] = []
  const contribution = createPageBundleContribution({
    sources: () => sources,
    publisherKeys: () => keys,
    warn: line => void warned.push(line),
  })
  const call = {} as never
  return {
    warned,
    list: () => contribution.operations.list(call, {}) as Promise<any>,
    read: (version: string, path: string, offset = 0, limit = 1_000_000) =>
      contribution.operations['read-file'](call, { version, path, offset, limit }) as Promise<any>,
  }
}

const instant = (text: string) => {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

const listed = (answer: any): string[] => answer.body.versions.map((each: any) => each.version)

describe('list answers the versions whose source is checked', () => {
  it('a version signed with a key of the publisher, with its four facts and the digest of its manifest', async () => {
    const shipped = scratch()
    const directory = bundle(shipped, '0.2.0')
    const { list, warned } = served({ shipped, named: [] })
    const manifest = readFileSync(join(directory, 'manifest.json'))
    expect(await list()).toEqual({
      outcome: 'succeeded',
      body: {
        versions: [
          { version: '0.2.0', digest: sha256(manifest), ...RELEASE, time: instant(RELEASE.time) },
        ],
      },
    })
    expect(warned).toEqual([])
  })

  it('from the directory the release ships and the ones the operator named, in the order of their time', async () => {
    const shipped = scratch()
    const named = scratch()
    bundle(shipped, '0.3.0', {
      release: JSON.stringify({ ...RELEASE, time: '2026-11-30T00:00:00.000Z' }),
    })
    bundle(named, '0.2.0')
    expect(listed(await served({ shipped, named: [named] }).list())).toEqual(['0.2.0', '0.3.0'])
  })

  it.each([
    ['not signed', { signedBy: null }, 'signature-missing'],
    [
      'signed with a key that is not the publisher’s',
      { signedBy: publisher() },
      'signature-invalid',
    ],
    ['without release.json', { release: null }, 'release.json'],
    [
      'with a release.json of a wrong shape',
      { release: JSON.stringify({ ...RELEASE, time: 'today' }) },
      'release.json',
    ],
  ] as const)(
    'a version %s is not listed, and the server says why once',
    async (_what, input, why) => {
      const shipped = scratch()
      bundle(shipped, '0.2.0', input)
      bundle(shipped, '0.1.0')
      const { list, warned } = served({ shipped, named: [] })
      expect(listed(await list())).toEqual(['0.1.0'])
      expect(listed(await list())).toEqual(['0.1.0'])
      expect(warned).toHaveLength(1)
      expect(warned[0]).toContain('0.2.0')
      expect(warned[0]).toContain(why)
    },
  )

  it('a version with a file changed after it was signed is not listed', async () => {
    const shipped = scratch()
    const directory = bundle(shipped, '0.2.0')
    writeFileSync(join(directory, 'assets', 'app.js'), 'alert(1)\n')
    const { list, warned } = served({ shipped, named: [] })
    expect(listed(await list())).toEqual([])
    expect(warned.join('\n')).toContain('digest-mismatch')
  })

  it('a directory whose name is no version name is not listed', async () => {
    const shipped = scratch()
    bundle(shipped, '.hidden')
    const { list, warned } = served({ shipped, named: [] })
    expect(listed(await list())).toEqual([])
    expect(warned.join('\n')).toContain('.hidden')
  })

  it('a directory whose name goes on past a version name is not listed', async () => {
    const shipped = scratch()
    bundle(shipped, '0.2.0 copy')
    const { list, warned } = served({ shipped, named: [] })
    expect(listed(await list())).toEqual([])
    expect(warned.join('\n')).toContain('0.2.0 copy')
  })

  it('a version listed once is judged again when its signature changes: signed by another key, it is not listed', async () => {
    const shipped = scratch()
    const directory = bundle(shipped, '0.2.0')
    const { list, warned } = served({ shipped, named: [] })
    expect(listed(await list())).toEqual(['0.2.0'])
    const manifest = readFileSync(join(directory, 'manifest.json'), 'utf8')
    writeFileSync(join(directory, 'manifest.sig'), publisher().signs(manifest))
    expect(listed(await list())).toEqual([])
    expect(warned.join('\n')).toContain('signature-invalid')
  })

  it('a version listed once is judged again when its manifest changes under the same signature: it is not listed', async () => {
    const shipped = scratch()
    const directory = bundle(shipped, '0.2.0')
    const { list, warned } = served({ shipped, named: [] })
    expect(listed(await list())).toEqual(['0.2.0'])
    const path = join(directory, 'manifest.json')
    writeFileSync(path, `${readFileSync(path, 'utf8')}\n`)
    expect(listed(await list())).toEqual([])
    expect(warned.join('\n')).toContain('signature-invalid')
  })

  it('a version whose release.json gives the publisher as no text is not listed', async () => {
    const shipped = scratch()
    bundle(shipped, '0.2.0', { release: JSON.stringify({ ...RELEASE, publisher: 7 }) })
    const { list, warned } = served({ shipped, named: [] })
    expect(listed(await list())).toEqual([])
    expect(warned.join('\n')).toContain('release.json does not give')
  })

  it('the same version in two places: once when the manifests are the same, not at all when they differ', async () => {
    const one = scratch()
    const two = scratch()
    const three = scratch()
    bundle(one, '0.2.0')
    bundle(two, '0.2.0')
    bundle(three, '0.2.0', { files: { 'index.html': '<!doctype html><title>other</title>' } })
    expect(listed(await served({ shipped: one, named: [two] }).list())).toEqual(['0.2.0'])
    const both = served({ shipped: one, named: [three] })
    expect(listed(await both.list())).toEqual([])
    expect(both.warned.join('\n')).toContain('0.2.0')
  })

  it('nothing when the release ships no directory', async () => {
    const shipped = join(scratch(), 'page-bundles')
    expect(await served({ shipped, named: [] }).list()).toEqual({
      outcome: 'succeeded',
      body: { versions: [] },
    })
  })

  it('basis-unavailable, not nothing, when a directory the operator named is not there or cannot be read', async () => {
    const shipped = scratch()
    bundle(shipped, '0.2.0')
    const absent = join(scratch(), 'gone')
    expect(await served({ shipped, named: [absent] }).list()).toEqual({
      outcome: 'basis-unavailable',
    })
    const locked = scratch()
    chmodSync(locked, 0o000)
    try {
      expect(await served({ shipped: locked, named: [] }).list()).toEqual({
        outcome: 'basis-unavailable',
      })
    } finally {
      chmodSync(locked, 0o755)
    }
  })
})

describe('read-file gives a part of a file of a listed version', () => {
  it('in parts, with the size of the file and its digest in the manifest', async () => {
    const shipped = scratch()
    bundle(shipped, '0.2.0', { files: { 'index.html': 'abcdefghij' } })
    const { read } = served({ shipped, named: [] })
    const first = await read('0.2.0', 'index.html', 0, 4)
    expect(first).toMatchObject({
      outcome: 'succeeded',
      body: { next: 4, bytes: 10, digest: sha256('abcdefghij') },
    })
    expect(Buffer.from(first.body.part).toString()).toBe('abcd')
    const last = await read('0.2.0', 'index.html', 8, 4)
    expect(Buffer.from(last.body.part).toString()).toBe('ij')
    expect(last.body.next).toBeNull()
    const past = await read('0.2.0', 'index.html', 20, 4)
    expect(past.body).toMatchObject({ next: null, bytes: 10 })
    expect(past.body.part).toHaveLength(0)
  })

  it('the manifest and its signature too, so that the client can check the version itself', async () => {
    const shipped = scratch()
    const directory = bundle(shipped, '0.2.0')
    const { read } = served({ shipped, named: [] })
    for (const path of ['manifest.json', 'manifest.sig']) {
      const answer = await read('0.2.0', path)
      const bytes = readFileSync(join(directory, path))
      expect(answer.outcome).toBe('succeeded')
      expect(Buffer.from(answer.body.part)).toEqual(bytes)
      expect(answer.body.digest).toBe(sha256(bytes))
    }
  })

  it('not-found for a version that is not listed and for a path not in its manifest', async () => {
    const shipped = scratch()
    bundle(shipped, '0.2.0')
    bundle(shipped, '0.3.0', { signedBy: null })
    const directory = bundle(shipped, '0.4.0')
    writeFileSync(join(directory, 'stray.txt'), 'x')
    const { read } = served({ shipped, named: [] })
    expect(await read('0.9.0', 'index.html')).toEqual({
      outcome: 'not-found',
      body: { reason: 'version' },
    })
    expect(await read('0.3.0', 'index.html')).toEqual({
      outcome: 'not-found',
      body: { reason: 'version' },
    })
    expect(await read('0.4.0', 'index.html')).toEqual({
      outcome: 'not-found',
      body: { reason: 'version' },
    })
    expect(await read('0.2.0', 'stray.txt')).toEqual({
      outcome: 'not-found',
      body: { reason: 'file' },
    })
    expect(await read('0.2.0', '../0.3.0/index.html')).toEqual({
      outcome: 'not-found',
      body: { reason: 'file' },
    })
  })

  it('limited when the part asked for is empty', async () => {
    const shipped = scratch()
    bundle(shipped, '0.2.0')
    expect(await served({ shipped, named: [] }).read('0.2.0', 'index.html', 0, 0)).toEqual({
      outcome: 'limited',
      body: {},
    })
  })

  it('basis-unavailable when the directories cannot be read', async () => {
    expect(
      await served({ shipped: scratch(), named: [join(scratch(), 'gone')] }).read(
        '0.2.0',
        'index.html',
      ),
    ).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})
