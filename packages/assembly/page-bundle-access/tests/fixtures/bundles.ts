import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export type Publisher = Readonly<{ publicKey: string; signs(manifest: string): string }>

/** A key pair of one test: no key is kept in the repository. */
export function publisher(): Publisher {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    signs: manifest => sign(null, Buffer.from(manifest), privateKey).toString('base64'),
  }
}

export const RELEASE = {
  note: '侧栏能放到右边',
  publisher: 'omne release',
  time: '2026-11-29T12:00:00.000Z',
  commit: 'b016c19dccb1ccb620f235b8e6e38141249be189',
}

export const scratch = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'page-bundles-')))

export const sha256 = (text: string | Uint8Array): string =>
  createHash('sha256').update(text).digest('hex')

type Bundle = Readonly<{
  files?: Readonly<Record<string, string>>
  /** The text of `release.json`; null leaves it out. */
  release?: string | null
  signedBy?: Publisher | null
}>

/** Writes one version directory of page bundles: the files, `release.json`, the manifest of their digests, its signature. */
export function bundle(root: string, name: string, input: Bundle = {}): string {
  const directory = join(root, name)
  const files: Record<string, string> = {
    'index.html': '<!doctype html><title>omne</title>',
    'assets/app.js': 'console.log("omne")\n',
    ...input.files,
  }
  const release = input.release === undefined ? JSON.stringify(RELEASE) : input.release
  if (release !== null) files['release.json'] = release
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true })
    writeFileSync(join(directory, path), text)
  }
  const listed = Object.fromEntries(
    Object.entries(files).map(([path, text]) => [path, sha256(text)]),
  )
  const manifest = `${JSON.stringify({ format: 1, entry: 'index.html', files: listed }, null, 2)}\n`
  writeFileSync(join(directory, 'manifest.json'), manifest)
  if (input.signedBy !== null)
    writeFileSync(join(directory, 'manifest.sig'), (input.signedBy ?? KEY).signs(manifest))
  return directory
}

export const KEY = publisher()
