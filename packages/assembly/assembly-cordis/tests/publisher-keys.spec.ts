import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MANIFEST_FILE,
  SIGNATURE_FILE,
  parsePublisherKeys,
  verifyVersion,
} from '@omne-harness/assembly-cordis'

function pair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privateKey }
}

function signed(by: ReturnType<typeof pair>): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'keys-')))
  writeFileSync(join(directory, 'index.html'), '<!doctype html>')
  const manifest = JSON.stringify({
    format: 1,
    entry: 'index.html',
    files: { 'index.html': createHash('sha256').update('<!doctype html>').digest('hex') },
  })
  writeFileSync(join(directory, MANIFEST_FILE), manifest)
  writeFileSync(
    join(directory, SIGNATURE_FILE),
    sign(null, Buffer.from(manifest), by.privateKey).toString('base64'),
  )
  return directory
}

describe('the public keys of the publisher an application ships: the one in use and the next', () => {
  it('reads one key or two', () => {
    const [now, next] = [pair(), pair()]
    expect(parsePublisherKeys(JSON.stringify({ keys: [now.publicKey] }))).toEqual({
      ok: true,
      keys: [now.publicKey],
    })
    expect(parsePublisherKeys(JSON.stringify({ keys: [now.publicKey, next.publicKey] }))).toEqual({
      ok: true,
      keys: [now.publicKey, next.publicKey],
    })
    expect(parsePublisherKeys(JSON.stringify({ keys: [] }))).toEqual({ ok: true, keys: [] })
  })

  it.each([
    ['not JSON', '{ keys'],
    ['no list of keys', JSON.stringify({ key: 'x' })],
    [
      'three keys',
      JSON.stringify({ keys: [pair().publicKey, pair().publicKey, pair().publicKey] }),
    ],
    [
      'a key that is no public key',
      JSON.stringify({ keys: ['-----BEGIN PUBLIC KEY-----\nnope\n-----END PUBLIC KEY-----\n'] }),
    ],
    ['a key that is not text', JSON.stringify({ keys: [1] })],
    [
      'a private key',
      JSON.stringify({
        keys: [pair().privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()],
      }),
    ],
  ])('refuses %s', (_what, text) => {
    expect(parsePublisherKeys(text).ok).toBe(false)
  })

  it('while a key is changed both are taken: a version signed with the old one and one with the new one both verify', async () => {
    const [old, next, stranger] = [pair(), pair(), pair()]
    const trust = { publisherKeys: [next.publicKey, old.publicKey], named: [] }
    for (const by of [old, next])
      expect(await verifyVersion(signed(by), trust)).toMatchObject({
        kind: 'verified',
        by: 'publisher',
      })
    expect(await verifyVersion(signed(stranger), trust)).toMatchObject({
      reason: 'signature-invalid',
    })
    expect(
      await verifyVersion(signed(old), { publisherKeys: [next.publicKey], named: [] }),
    ).toMatchObject({
      reason: 'signature-invalid',
    })
  })
})
