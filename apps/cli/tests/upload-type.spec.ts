import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readUpload } from '../src/media-command.ts'

let root: string
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'omne-upload-type-')))
})
afterAll(() => rm(root, { recursive: true }))

async function typeOf(name: string): Promise<string | null> {
  const file = join(root, name)
  await writeFile(file, 'x')
  const read = await readUpload(file)
  return 'mediaType' in read ? read.mediaType : null
}

it.each([
  ['a.png', 'image/png'],
  ['a.JPG', 'image/jpeg'],
  ['a.jpeg', 'image/jpeg'],
  ['a.webp', 'image/webp'],
  ['a.wav', 'audio/wav'],
  ['a.mp3', 'audio/mpeg'],
  ['a.mp4', 'video/mp4'],
  ['a.pdf', 'application/pdf'],
])('takes %s as %s from its name', async (name, type) => {
  expect(await typeOf(name)).toBe(type)
})

it.each([
  'a.gif',
  'a.svg',
  'a.m4v',
  'a.mov',
  'a.webm',
  'a.txt',
  'a.md',
  'a.json',
  'a.docx',
  'a.zip',
  'png',
  '.png',
])('asks for the type of %s: its name says none', async name => {
  expect(await typeOf(name)).toBeNull()
})
