import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyVersion } from '@omne-harness/assembly-cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { signPageBundle } from '../src/page-bundle.ts'
import { main } from '../src/sign-page-bundle.ts'

const scratch: string[] = []
afterEach(() => {
  for (const directory of scratch.splice(0)) rmSync(directory, { recursive: true, force: true })
})

/** A key pair of this test only: no key is kept in the repository. */
function keys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

function built(): { page: string; out: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'page-bundle-')))
  scratch.push(root)
  const page = join(root, 'page')
  mkdirSync(join(page, 'assets'), { recursive: true })
  writeFileSync(join(page, 'index.html'), '<!doctype html><div id="root"></div>')
  writeFileSync(join(page, 'assets', 'app.js'), 'console.log("omne")\n')
  writeFileSync(join(page, 'protocols.json'), '[]\n')
  return { page, out: join(root, 'out') }
}

const RELEASE = {
  note: '侧栏能放到右边',
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dccb1ccb620f235b8e6e38141249be189',
}

describe('a page bundle the server supplies, signed in the release flow', () => {
  it('is the page with its release.json under the signature, and a key of the publisher verifies it', async () => {
    const { page, out } = built()
    const key = keys()
    const signed = await signPageBundle({
      page,
      out,
      version: '0.2.0',
      release: RELEASE,
      privateKey: key.privateKey,
    })
    expect(signed.directory).toBe(join(out, '0.2.0'))
    expect(JSON.parse(readFileSync(join(signed.directory, 'release.json'), 'utf8'))).toEqual(
      RELEASE,
    )
    const manifest = JSON.parse(readFileSync(join(signed.directory, 'manifest.json'), 'utf8'))
    expect(Object.keys(manifest.files).sort()).toEqual([
      'assets/app.js',
      'index.html',
      'protocols.json',
      'release.json',
    ])
    const trust = { publisherKeys: [key.publicKey], named: [] }
    expect(await verifyVersion(signed.directory, trust)).toMatchObject({
      kind: 'verified',
      by: 'publisher',
    })
    expect(
      await verifyVersion(signed.directory, { publisherKeys: [keys().publicKey], named: [] }),
    ).toMatchObject({
      reason: 'signature-invalid',
    })
  })

  it.each([
    ['a version name of other letters', { version: '../0.2.0' }, 'page-bundle-version-name'],
    [
      'a time that is no instant',
      { release: { ...RELEASE, time: 'today' } },
      'page-bundle-time-not-an-instant',
    ],
  ])('refuses %s', async (_what, change, why) => {
    const { page, out } = built()
    const input = {
      page,
      out,
      version: '0.2.0',
      release: RELEASE,
      privateKey: keys().privateKey,
      ...change,
    }
    await expect(signPageBundle(input)).rejects.toThrow(why)
  })

  it('does not sign over a version already made', async () => {
    const { page, out } = built()
    const input = { page, out, version: '0.2.0', release: RELEASE, privateKey: keys().privateKey }
    await signPageBundle(input)
    await expect(signPageBundle(input)).rejects.toThrow('page-bundle-version-exists')
  })

  it('the command takes the key only from the environment', async () => {
    const { page, out } = built()
    const argv = [
      '--page',
      page,
      '--out',
      out,
      '--version',
      '0.2.0',
      '--note',
      RELEASE.note,
      '--publisher',
      RELEASE.publisher,
      '--time',
      RELEASE.time,
      '--commit',
      RELEASE.commit,
    ]
    await expect(main(argv, {})).rejects.toThrow('PAGE_BUNDLE_PRIVATE_KEY is not set')
    const printed = JSON.parse(await main(argv, { PAGE_BUNDLE_PRIVATE_KEY: keys().privateKey }))
    expect(printed).toEqual({
      directory: join(out, '0.2.0'),
      digest: expect.stringMatching(/^[0-9a-f]{64}$/u),
    })
  })
})
