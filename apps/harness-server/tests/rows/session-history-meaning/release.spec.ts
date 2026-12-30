// @module-tag slow
// Starts the release tree with a model of seven words, had from a server of this test.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

// The car and the vehicle lie close together, the bird far from both.
const VECTORS = {
  '[PAD]': [0, 0, 0, 0],
  '[UNK]': [0, 0, 0, 9],
  the: [0, 0, 0, 1],
  car: [60, 9, 0, 0],
  vehicle: [58, 12, 1, 0],
  bird: [-9, 60, 40, 0],
  sings: [-12, 50, 52, 0],
}
const tokenizer = Buffer.from(
  JSON.stringify({
    added_tokens: [],
    model: {
      type: 'WordPiece',
      unk_token: '[UNK]',
      vocab: Object.fromEntries(Object.keys(VECTORS).map((word, at) => [word, at])),
    },
  }),
)
const rows = Buffer.from(Int8Array.from(Object.values(VECTORS).flat()).buffer)
const header = Buffer.from(
  JSON.stringify({
    embeddings: { dtype: 'I8', shape: [rows.length / 4, 4], data_offsets: [0, rows.length] },
  }),
)
const size = Buffer.alloc(8)
size.writeBigUInt64LE(BigInt(header.length))
const FILES = {
  'model.safetensors': Buffer.concat([size, header, rows]),
  'tokenizer.json': tokenizer,
}

const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

async function modelServer() {
  const asked: string[] = []
  const server = createServer((request, response) => {
    const name = request.url!.slice(1) as keyof typeof FILES
    asked.push(name)
    response.end(FILES[name])
  })
  await new Promise<void>(up => server.listen(0, '127.0.0.1', up))
  closers.push(() => server.close())
  const { port } = server.address() as { port: number }
  return { asked, from: `http://127.0.0.1:${String(port)}/` }
}

const modelFrom = (from: string) => ({
  name: 'seven-words-1',
  from: [from],
  files: Object.entries(FILES).map(([name, content]) => ({
    name,
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  })),
})

const ended = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the Run to end',
    () => historyOf(tree, session),
    found => found.some(entry => entry.kind === 'run.terminal'),
  )

it(
  'brings the model only once a person turns it on, finds by meaning what holds none of the words, and leaves nothing when it is turned off (SH-19)',
  { timeout: 300_000 },
  async () => {
    const { asked, from } = await modelServer()
    let stateRoot = ''
    const rowConfigAt = (at: string) => {
      stateRoot = at
      return { 'session-history-meaning': { model: modelFrom(from), settleMs: 50, retryMs: 50 } }
    }
    const script = toolCallsThenText(() => [])
    await onReleaseTree({ script, rowConfigAt }, async tree => {
      const car = await tree.startSession('the car')
      const bird = await tree.startSession('the bird sings')
      await Promise.all([ended(tree, car), ended(tree, bird)])
      const tenant = tenantOf(savedTenant(tree.home))
      const { session: client } = tree.clients
      const content = { kind: 'literals', all: ['vehicle'], caseSensitive: false } as const
      const search = async () => {
        const found = await client['search-history']({
          tenant,
          content,
          closest: true,
          kinds: ['message.user'],
          cursor: null,
        })
        if (found.outcome !== 'succeeded') throw new Error(JSON.stringify(found))
        return found.body
      }
      const vectors = () =>
        readdirSync(join(stateRoot, 'history-index'), { recursive: true }).filter(name =>
          /n\d+\.db$/u.test(String(name)),
        )
      expect(await search()).toMatchObject({ hits: [] })
      expect(await search()).not.toHaveProperty('meaning')
      expect(asked).toEqual([])
      expect(existsSync(join(stateRoot, 'history-meaning-models'))).toBe(false)

      await turn(tree, true)
      const through = await pollUntil(
        'all to be read',
        search,
        ({ meaning }) => meaning === undefined,
      )
      expect(through.hits[0]).toMatchObject({
        session: car,
        snippet: { match: '', after: 'the car' },
      })
      expect(asked.toSorted()).toEqual(Object.keys(FILES))
      expect(vectors()).toHaveLength(1)

      await turn(tree, false)
      await pollUntil('it to be given up', search, () => vectors().length === 0)
      expect(await search()).toMatchObject({ hits: [] })
    })
  },
)

/** As a person does on the settings page. */
async function turn(tree: ReleaseTree, on: boolean): Promise<void> {
  const target = {
    tenant: tenantOf(savedTenant(tree.home)),
    owner: { kind: 'independent', providerId: 'session', definitionId: 'history-search' },
    item: 'by-meaning',
  } as const
  const { assets } = tree.clients
  const described = await assets['describe-setting'](target)
  if (described.outcome !== 'succeeded') throw new Error(JSON.stringify(described))
  const { revision } = described.body.item
  const value = { kind: 'ordinary', value: { kind: 'boolean', value: on } } as const
  const operation = `turn-${String(on)}`
  const written = await assets['set-setting']({
    ...target,
    operation,
    expectedRevision: revision,
    value,
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}
