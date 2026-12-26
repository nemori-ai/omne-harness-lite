import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { writeSessionOwners } from '@omne-harness/cli'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  defaultAnswer,
  sessionId,
  startFakeService,
  tenantText,
  type Answer,
  type FakeService,
  type Seen,
} from './support/fake-service.ts'
import { runInProcess } from './support/in-process.ts'

let root: string
let state: string
const services: FakeService[] = []
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'omne-ref-')))
  state = join(root, 'state')
  mkdirSync(join(root, 'docs'))
  for (const name of ['cart.ts', 'odd:12']) writeFileSync(join(root, name), 'x')
})
afterEach(async () => {
  await Promise.all(services.splice(0).map(service => service.close()))
  rmSync(root, { recursive: true, force: true })
})

const cli = (argv: readonly string[]) =>
  runInProcess(argv, { omneHome: state, homeDirectory: join(root, 'home') })
const thingAt = (path: string) => ({
  source: 'things',
  identity: path,
  version: 'sha256:v',
  shown: `@${path.split('/').at(-1) ?? ''}`,
  name: path.split('/').at(-1),
  kind: '文件',
  icon: 'file',
  directory: '',
  workspace: 'shop',
  match: null,
  why: null,
  opens: false,
  ignored: false,
  link: false,
})
const placeOf = ({ body }: Seen) => (body['at'] as { path: string }).path

async function serve(over: (seen: Seen) => Answer | undefined = () => undefined) {
  const service = await startFakeService(seen => {
    const given = over(seen)
    if (given !== undefined) return given
    return seen.operation === 'locate-mention'
      ? { outcome: 'succeeded', body: { thing: thingAt(placeOf(seen)) } }
      : defaultAnswer(seen)
  })
  services.push(service)
  await cli(['login', '--login-identifier', 'alice', '--server', service.origin])
  expect(writeSessionOwners(state, new Map([[sessionId, tenantText]])).kind).toBe('written')
  return service
}
const operations = (service: FakeService) =>
  service.seen.map(seen => seen.operation).filter(name => name !== 'issue-login')
const mentionsOf = (service: FakeService) =>
  service.seen.findLast(({ body }) => 'message' in body)?.body['mentions']
const send = (...more: string[]) => cli(['send-input', '--session', sessionId, ...more])

it('asks where each is, by its whole path, and sends them beside the words with their lines', async () => {
  const service = await serve()
  const at = (name: string) => join(root, name)
  const run = await send(
    '--text',
    'look at @cart.ts',
    '--ref',
    relative(process.cwd(), `${at('cart.ts')}:9-12`),
    '--ref',
    `${at('cart.ts')}:3`,
    '--ref',
    at('docs'),
    '--ref',
    at('odd:12'),
  )
  expect(run.code, run.stderr).toBe(0)
  const asked = service.seen.filter(({ operation }) => operation === 'locate-mention')
  expect(asked.map(placeOf)).toEqual(['cart.ts', 'cart.ts', 'docs', 'odd:12'].map(at))
  expect(asked[0]?.body).toMatchObject({ tenant: tenantText, session: sessionId })
  expect(operations(service).at(-1)).toBe('send-input')
  const common = { source: 'things', version: 'sha256:v', by: 'person', at: null, drafted: false }
  expect(mentionsOf(service)).toEqual([
    { ...common, identity: at('cart.ts'), shown: '@cart.ts:9-12', lines: { from: 9, to: 12 } },
    { ...common, identity: at('cart.ts'), shown: '@cart.ts:3', lines: { from: 3, to: 3 } },
    { ...common, identity: at('docs'), shown: '@docs' },
    { ...common, identity: at('odd:12'), shown: '@odd:12' },
  ])
})

it('an urgent input points at things the same way; one that points at none says nothing of it', async () => {
  const service = await serve()
  const urgent = ['interrupt-input', '--session', sessionId, '--text', 'x']
  expect((await cli([...urgent, '--ref', join(root, 'cart.ts')])).code).toBe(0)
  expect(mentionsOf(service)).toHaveLength(1)
  expect((await send('--text', 'x')).code).toBe(0)
  expect(mentionsOf(service)).toBeUndefined()
})

it('sends nothing when one is nowhere the session reaches, says which, and ends with 3', async () => {
  const service = await serve(seen =>
    seen.operation === 'locate-mention' && placeOf(seen).endsWith('docs')
      ? { outcome: 'succeeded', body: { thing: null } }
      : undefined,
  )
  const docs = join(root, 'docs')
  const run = await send('--text', 'x', '--ref', join(root, 'cart.ts'), '--ref', docs)
  expect(run.code).toBe(3)
  expect(run.stderr).toContain(docs)
  expect(run.stderr).not.toContain('cart.ts')
  expect(operations(service)).not.toContain('send-input')
})

it('sends nothing when it cannot be told where one is, and does not say that it is nowhere', async () => {
  const service = await serve(seen =>
    seen.operation === 'locate-mention' ? { outcome: 'basis-unavailable', body: {} } : undefined,
  )
  const run = await send('--text', 'x', '--ref', join(root, 'cart.ts'))
  expect(run.code).toBe(4)
  expect(run.stderr).toContain('cannot be told where')
  expect(operations(service)).not.toContain('send-input')
})

it.each([
  ['gone', 'not there any more'],
  ['unavailable', 'cannot be checked now'],
  ['no-source', 'knows nothing of its kind'],
])('says which one the server did not take, and why: %s ends with 3', async (why, said) => {
  await serve(seen =>
    seen.operation === 'send-input'
      ? {
          outcome: 'invalid',
          body: { field: 'f', reason: 'r', refused: { code: 'mention-refused', mention: 1, why } },
        }
      : undefined,
  )
  const [cart, docs] = [join(root, 'cart.ts'), join(root, 'docs')]
  const run = await send('--text', 'x', '--ref', cart, '--ref', docs)
  expect(run.code).toBe(3)
  expect(run.stderr).toContain(docs)
  expect(run.stderr).toContain(said)
})

it('a reference alone, lines that are none and lines of a directory are usage errors, and nothing is sent', async () => {
  const service = await serve()
  const cart = join(root, 'cart.ts')
  expect((await send('--ref', cart)).code).toBe(2)
  for (const wrong of [`${cart}:0`, `${cart}:9-3`, `${join(root, 'docs')}:2`]) {
    const run = await send('--text', 'x', '--ref', wrong)
    expect(run.code, wrong).toBe(2)
    expect(run.stderr).toMatch(/lines/u)
  }
  expect(operations(service)).toEqual([])
})
