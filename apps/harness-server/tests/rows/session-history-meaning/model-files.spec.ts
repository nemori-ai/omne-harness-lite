import { createHash } from 'node:crypto'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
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
  from: ['https://models.test/model/'],
  files: Object.entries(CONTENT).map(([name, text]) => ({
    name,
    bytes: text.length,
    sha256: createHash('sha256').update(text).digest('hex'),
  })),
}
const signal = new AbortController().signal
type Answer = string | Response | Error
const served = (over: Readonly<Record<string, Answer>> = {}) =>
  vi.fn(async (url: string, _after: number, _signal: AbortSignal) => {
    const name = url.slice(url.lastIndexOf('/') + 1)
    const answer = over[url] ?? over[name] ?? CONTENT[name]!
    if (answer instanceof Error) throw answer
    return typeof answer === 'string' ? new Response(answer) : answer
  })
// Long enough that a busy machine is not taken for a silent one, but where silence is what is tested.
const brought = (
  root: string,
  fetching: ReturnType<typeof served>,
  from = source.from,
  quietMs = 10_000,
) => modelAt(root, { ...source, from }, { fetching, quietMs }, signal)
/** What comes of a file before the other side falls silent, or breaks off. */
const begun = (text: string, breaksAfter?: () => Promise<unknown>) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text))
        void breaksAfter?.().then(() => controller.error(new Error('reset')))
      },
    }),
  )

it('brings each file once, from where the deployment says, and asks nobody when they are there', async () => {
  const root = temporary()
  const fetching = served()
  const directory = await brought(root, fetching)
  expect(fetching.mock.calls.map(([url]) => url)).toEqual([
    'https://models.test/model/a.bin',
    'https://models.test/model/b.json',
  ])
  expect(readFileSync(join(directory, 'b.json'), 'utf8')).toBe('second one')
  expect(await brought(root, fetching)).toBe(directory)
  expect(fetching).toHaveBeenCalledTimes(2)
})

it('brings again a file that lies there changed', async () => {
  const root = temporary()
  const directory = await brought(root, served())
  writeFileSync(join(directory, 'a.bin'), 'fIrst')
  const fetching = served()
  await brought(root, fetching)
  expect(fetching).toHaveBeenCalledOnce()
  expect(readFileSync(join(directory, 'a.bin'), 'utf8')).toBe('first')
})

it.each([
  ['other bytes', 'fIrst', 'not the file'],
  ['fewer', 'fir', 'not the file'],
])('keeps nothing of a file that comes as %s', async (_label, answer, why) => {
  const root = temporary()
  await expect(brought(root, served({ 'a.bin': answer }))).rejects.toThrow(why)
  expect(readdirSync(join(root, source.name))).toEqual([])
})

it.each([
  ['more', 'first and more', 'longer than it is'],
  ['a refusal', new Response('', { status: 404 }), 'answered 404'],
  ['nothing, for too long', begun(''), 'nothing comes'],
])(
  'does not take a file that comes as %s, and takes it right the next time',
  async (_label, answer, why) => {
    const root = temporary()
    const once = brought(root, served({ 'a.bin': answer }), source.from, 1000)
    await expect(once).rejects.toThrow(why)
    const again = async () => brought(root, served()).catch(() => brought(root, served()))
    expect(readFileSync(join(await again(), 'a.bin'), 'utf8')).toBe('first')
  },
)

it.each([true, false])(
  'goes on where it was cut short, or anew where the other side cannot',
  async can => {
    const root = temporary()
    // What was not on the disk yet when it broke is lost with it.
    const written = () =>
      vi.waitFor(() => expect(statSync(join(root, source.name, 'a.bin.part')).size).toBe(3), 10_000)
    await expect(brought(root, served({ 'a.bin': begun('fir', written) }))).rejects.toThrow('reset')
    const rest = can ? new Response('st', { status: 206 }) : 'first'
    const fetching = served({ 'a.bin': rest })
    expect(readFileSync(join(await brought(root, fetching), 'a.bin'), 'utf8')).toBe('first')
    expect(fetching.mock.calls.map(([, after]) => after)).toEqual([3, 0])
  },
)

it('asks the next address where one cannot be reached or gives the wrong bytes', async () => {
  const from = ['https://a.test/', 'https://b.test/', 'https://c.test/']
  const fetching = served({
    'https://a.test/a.bin': new Error('no route'),
    'https://b.test/a.bin': 'fIrst',
  })
  const directory = await brought(temporary(), fetching, from)
  expect(readFileSync(join(directory, 'a.bin'), 'utf8')).toBe('first')
  expect(fetching.mock.calls.map(([url]) => url)).toEqual([
    'https://a.test/a.bin',
    'https://b.test/a.bin',
    'https://c.test/a.bin',
    'https://a.test/b.json',
  ])
})

it('stops at once when it is told to, and asks nobody else', async () => {
  const stopping = new AbortController()
  const fetching = vi.fn(async (_url: string, _after: number, stop: AbortSignal) => {
    stopping.abort(new Error('stopping'))
    stop.throwIfAborted()
    return new Response()
  })
  const from = ['https://a.test/', 'https://b.test/']
  const bringing = modelAt(
    temporary(),
    { ...source, from },
    { fetching, quietMs: 50 },
    stopping.signal,
  )
  await expect(bringing).rejects.toThrow('stopping')
  expect(fetching).toHaveBeenCalledOnce()
})
