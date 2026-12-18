import { describe, expect, it } from 'vitest'
import {
  PACKAGE_PART_BYTES,
  PackageReadFailure,
  createDigester,
  digestBytes,
  isReadBody,
  streamOf,
  packageBody,
  packageDigest,
  packageValue,
  type JsonValue,
  type PackageReader,
} from '../src/index.ts'

const encoder = new TextEncoder()

describe('digestBytes', () => {
  it.each([
    ['', 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ])('gives the known SHA-256 of %j', (text, digest) => {
    expect(digestBytes(encoder.encode(text))).toBe(digest)
  })
})

describe('packageDigest', () => {
  const skill = {
    path: 'SKILL.md',
    digest: 'sha256:a7937b64b8caa58f03721bb6bacf5c78cb235febe0e70b1b84cd99541461a08e',
  }
  const script = {
    path: 'scripts/run.sh',
    digest: 'sha256:8ff76b84557c1745fe2003155f68de27f0c501ccceefd947b5746fe7a7de831e',
  }

  it('gives the known digest of `<path>\\0<digest>\\n` for each entry in path order', () => {
    expect(packageDigest([skill, script])).toBe(
      'sha256:5c84fd2a9636516cf2da8e7e585f434a4a4da68f1ca81a38cf6982ab6af97e5a',
    )
  })

  it('gives the same digest whatever the order of the entries', () => {
    expect(packageDigest([script, skill])).toBe(packageDigest([skill, script]))
  })

  it('orders the paths by UTF-16 code units: an uppercase letter comes before a lowercase one', () => {
    const upper = { path: 'B', digest: skill.digest }
    const lower = { path: 'a', digest: script.digest }
    const inOrder = packageDigest([upper, lower])
    expect(packageDigest([lower, upper])).toBe(inOrder)
    expect(inOrder).toBe(digestBytes(encoder.encode(`B\0${skill.digest}\na\0${script.digest}\n`)))
  })

  it('gives the digest of no bytes for a package without entries', () => {
    expect(packageDigest([])).toBe(digestBytes(new Uint8Array()))
  })
})

describe('packageBody', () => {
  const manifest = { entries: [{ path: 'MAIN.md', bytes: 3, digest: 'sha256:1' }] }
  const declared: JsonValue = {
    kind: 'object',
    entries: [{ key: 'name', value: { kind: 'string', value: 'lamp' } }],
  }

  it('is the declaration with the manifest, as a body read by the assets', () => {
    const made = packageBody(declared, manifest)
    if (!('ok' in made)) throw new Error(JSON.stringify(made))
    expect(isReadBody(made.ok)).toBe(true)
    expect(made.ok).toEqual({
      kind: 'object',
      entries: [
        { key: 'name', value: { kind: 'string', value: 'lamp' } },
        {
          key: 'manifest',
          value: {
            kind: 'object',
            entries: [
              {
                key: 'entries',
                value: {
                  kind: 'array',
                  items: [
                    {
                      kind: 'object',
                      entries: [
                        { key: 'path', value: { kind: 'string', value: 'MAIN.md' } },
                        { key: 'bytes', value: { kind: 'number', lexeme: '3' } },
                        { key: 'digest', value: { kind: 'string', value: 'sha256:1' } },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    })
  })

  it('refuses a declaration that is no object or names a manifest itself, and one too large', () => {
    const shape = { failure: { kind: 'invalid-package', reason: 'declaration-shape' } }
    expect(packageBody({ kind: 'string', value: 'x' }, manifest)).toEqual(shape)
    const named: JsonValue = {
      kind: 'object',
      entries: [
        { key: 'name', value: { kind: 'string', value: 'lamp' } },
        { key: 'manifest', value: { kind: 'null' } },
      ],
    }
    expect(packageBody(named, manifest)).toEqual(shape)
    const long: JsonValue = {
      kind: 'object',
      entries: [{ key: 'text', value: { kind: 'string', value: 'x'.repeat(70_000) } }],
    }
    expect(packageBody(long, manifest)).toEqual({
      failure: { kind: 'record-rejected', reason: 'limit_exceeded' },
    })
  })
})

describe('packageValue', () => {
  const files: Readonly<Record<string, string>> = {
    'plugin.json': JSON.stringify({
      server: { members: [{ key: 'a' }, { key: 'b', data: { 'a/b': 1, 'm~n': [true, 'x'] } }] },
    }),
    'notes.txt': 'not json',
  }
  const reader: PackageReader = {
    manifest: async () => ({
      ok: {
        entries: Object.entries(files).map(([path, text]) => ({
          path,
          bytes: encoder.encode(text).length,
          digest: digestBytes(encoder.encode(text)),
        })),
      },
    }),
    open: async (path, expected) => {
      const text = files[path]
      return text === undefined || digestBytes(encoder.encode(text)) !== expected
        ? { failure: 'entry-not-found' }
        : { ok: encoder.encode(text) }
    },
  }

  it('is the value a JSON Pointer names in a JSON file of the package, as a body read by the assets', async () => {
    const data = await packageValue(reader, 'plugin.json#/server/members/1/data')
    expect(isReadBody(data)).toBe(true)
    expect(data).toEqual({
      kind: 'object',
      entries: [
        { key: 'a/b', value: { kind: 'number', lexeme: '1' } },
        {
          key: 'm~n',
          value: {
            kind: 'array',
            items: [
              { kind: 'boolean', value: true },
              { kind: 'string', value: 'x' },
            ],
          },
        },
      ],
    })
    const data1 = '#/server/members/1/data'
    expect(await packageValue(reader, `plugin.json${data1}/a~1b`)).toEqual({
      kind: 'number',
      lexeme: '1',
    })
    expect(await packageValue(reader, `plugin.json${data1}/m~0n/1`)).toEqual({
      kind: 'string',
      value: 'x',
    })
  })

  it.each([
    ['no pointer', 'plugin.json'],
    ['no such file', 'other.json#/server'],
    ['a file that is no JSON', 'notes.txt#'],
    ['a pointer that does not start with a slash', 'plugin.json#server'],
    ['no such member', 'plugin.json#/server/members/2'],
    ['an index with a leading zero', 'plugin.json#/server/members/01'],
    ['a step into a value that is no container', 'plugin.json#/server/members/0/key/x'],
    ['no such key', 'plugin.json#/client'],
  ])('is undefined for %s', async (_case, valueAt) => {
    expect(await packageValue(reader, valueAt)).toBeUndefined()
  })
})

describe('streamOf over a reader without a stream of its own', () => {
  const bytes = new Uint8Array(2 * PACKAGE_PART_BYTES + 5).map((_, at) => at % 251)
  const digest = digestBytes(bytes)
  const whole: PackageReader = {
    manifest: async () => ({
      ok: { entries: [{ path: 'a.bin', bytes: bytes.byteLength, digest }] },
    }),
    open: async (path, expected) =>
      path === 'a.bin' && expected === digest ? { ok: bytes } : { failure: 'entry-not-found' },
  }
  const sizes = async (parts: AsyncIterable<Uint8Array>) => {
    const seen: number[] = []
    for await (const part of parts) seen.push(part.byteLength)
    return seen
  }

  it('reads it whole once and cuts it into parts of 4 MiB, the last one shorter', async () => {
    expect(PACKAGE_PART_BYTES).toBe(4 * 1024 * 1024)
    expect(await sizes(streamOf(whole, 'a.bin', digest))).toEqual([
      PACKAGE_PART_BYTES,
      PACKAGE_PART_BYTES,
      5,
    ])
    expect(await sizes(streamOf(whole, 'a.bin', digest, { offset: 3, length: 10 }))).toEqual([10])
    expect(
      await sizes(streamOf(whole, 'a.bin', digest, { offset: bytes.byteLength, length: 9 })),
    ).toEqual([])
  })

  it('ends with the failure the whole read answers, named as such', async () => {
    const ending = await sizes(streamOf(whole, 'b.bin', digest)).catch((error: unknown) => error)
    expect(ending).toBeInstanceOf(PackageReadFailure)
    expect(ending).toMatchObject({
      name: 'PackageReadFailure',
      failure: 'entry-not-found',
      message: 'package read failed: entry-not-found',
    })
  })
})

describe('createDigester', () => {
  it('gives over parts what digestBytes gives over the whole', () => {
    const digester = createDigester()
    digester.update(encoder.encode('a'))
    digester.update(encoder.encode('bc'))
    expect(digester.digest()).toBe(digestBytes(encoder.encode('abc')))
  })
})
