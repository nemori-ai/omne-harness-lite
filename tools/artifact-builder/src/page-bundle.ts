import { createHash, type KeyObject } from 'node:crypto'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { signVersion, versionManifestFile } from './index.ts'

const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/u
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u

export type PageRelease = Readonly<{
  note: string
  publisher: string
  time: string
  commit: string
}>

export type PageBundleInput = Readonly<{
  /** The built page of the desktop application, its entry `index.html`. */
  page: string
  /** Where the signed version directory is made, under its version name. */
  out: string
  version: string
  release: PageRelease
  privateKey: string | KeyObject
}>

/** Makes a page bundle the server supplies: a copy of the page, its `release.json`, the manifest of every file and its signature. */
export async function signPageBundle(
  input: PageBundleInput,
): Promise<Readonly<{ directory: string; digest: string }>> {
  const { version, release } = input
  if (!NAME.test(version)) throw new Error('page-bundle-version-name')
  if (!INSTANT.test(release.time)) throw new Error('page-bundle-time-not-an-instant')
  const directory = join(input.out, version)
  if (existsSync(directory)) throw new Error('page-bundle-version-exists')
  cpSync(input.page, directory, { recursive: true, verbatimSymlinks: true })
  const { note, publisher, time, commit } = release
  writeFileSync(
    join(directory, 'release.json'),
    `${JSON.stringify({ note, publisher, time, commit }, null, 2)}\n`,
  )
  await signVersion(directory, { entry: 'index.html', privateKey: input.privateKey })
  const manifest = readFileSync(join(directory, versionManifestFile))
  return { directory, digest: createHash('sha256').update(manifest).digest('hex') }
}
