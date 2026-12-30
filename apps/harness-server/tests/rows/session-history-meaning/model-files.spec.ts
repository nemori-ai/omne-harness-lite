import { createHash } from 'node:crypto'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { modelAt, type ModelSource } from '../../../src/rows/session-history-meaning/model-files.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const temporary = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'meaning-model-')))
  roots.push(root)
  return root
}
const CONTENT: Readonly<Record<string, string>> = { 'a.bin': 'first', 'b.json': 'second one' }
const source: ModelSource = {
  name: 'model-1',
  from: 'https://models.test/model/',
  files: Object.entries(CONTENT).map(([name, text]) => ({
    name,
    bytes: text.length,
    sha256: createHash('sha256').update(text).digest('hex'),
  })),
}
const signal = new AbortController().signal
const served = (over: Readonly<Record<string, string | Response>> = {}) =>
  vi.fn(async (url: string) => {
    const name = url.slice(source.from.length)
    const answer = over[name] ?? CONTENT[name]!
    return typeof answer === 'string' ? new Response(answer) : answer
  })

it('brings each file once, from where the deployment says, and asks nobody when they are there', async () => {
  const root = temporary()
  const fetching = served()
  const directory = await modelAt(root, source, fetching, signal)
  expect(fetching.mock.calls.map(([url]) => url)).toEqual([
    'https://models.test/model/a.bin',
    'https://models.test/model/b.json',
  ])
  expect(readFileSync(join(directory, 'b.json'), 'utf8')).toBe('second one')
  expect(await modelAt(root, source, fetching, signal)).toBe(directory)
  expect(fetching).toHaveBeenCalledTimes(2)
})

it('brings again a file that lies there changed', async () => {
  const root = temporary()
  const directory = await modelAt(root, source, served(), signal)
  writeFileSync(join(directory, 'a.bin'), 'fIrst')
  const fetching = served()
  await modelAt(root, source, fetching, signal)
  expect(fetching).toHaveBeenCalledOnce()
  expect(readFileSync(join(directory, 'a.bin'), 'utf8')).toBe('first')
})

it.each([
  ['other bytes', 'fIrst', 'not the file'],
  ['fewer', 'fir', 'not the file'],
  ['more', 'first and more', 'longer than it is'],
  ['a refusal', new Response('', { status: 404 }), 'answered 404'],
])('keeps nothing of a file that comes as %s', async (_label, answer, why) => {
  const root = temporary()
  await expect(modelAt(root, source, served({ 'a.bin': answer }), signal)).rejects.toThrow(why)
  expect(readdirSync(join(root, source.name))).toEqual([])
})
