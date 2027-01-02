import { tenantCodec } from '@omne-harness/legal-identity'
import type { WorkStanding } from '@omne-harness/session-contract'
import { instanceId, lineOfWork, relativePath } from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import {
  attemptIsOver,
  copyUsesOf,
  landingPermits,
  type PermitPorts,
} from '../../../src/rows/workspace-copies/uses.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const text = tenantCodec.encode(tenant)
if (!text.ok) throw new Error('no tenant')
const copy = instanceId(`wsi_${'c'.repeat(26)}`)!
const at = { copy, tenant: text.value, line: lineOfWork('ses_1')! }
const lines = (answer: object): PermitPorts['lines'] => ({
  standing: async () => answer as WorkStanding,
})
const work = (stands: string) => ({ kind: 'work', stands })

it('a copy is in use while a round of its line goes on or is to come, and it is not known while the line cannot be told', async () => {
  const uses = (answer: object) => copyUsesOf(lines(answer)).isInUse(at)
  expect(await uses(work('running'))).toBe(true)
  expect(await uses(work('waiting'))).toBe(true)
  for (const stands of ['quiet', 'archived', 'frozen']) expect(await uses(work(stands))).toBe(false)
  expect(await uses({ kind: 'none' })).toBe(false)
  expect(await uses({ kind: 'unavailable' })).toBe('unavailable')
})

it('an attempt is over once its round is, and not while that cannot be told', async () => {
  const isOver = (answer: object) => attemptIsOver(lines(answer))(at)
  expect(await isOver(work('running'))).toBe(false)
  expect(await isOver(work('quiet'))).toBe(true)
  expect(await isOver({ kind: 'none' })).toBe(true)
  expect(await isOver({ kind: 'unavailable' })).toBe(false)
})

const PATHS = ['src/fee.ts', 'src/gen/fee.ts', 'kept/tax.ts'].map(path => relativePath(path)!)
const mayWrite = (options: {
  stands?: string
  onlyRead?: readonly { root: string; but: readonly string[] }[]
  root?: string | null
  line?: object
  isLet?: boolean
}) =>
  landingPermits({
    lines: lines(options.line ?? work('running')),
    writingAs: async () =>
      ({ stands: options.stands ?? 'allowed', onlyRead: options.onlyRead ?? [] }) as never,
    rootOf: async () => (options.root === undefined ? '/shop' : options.root),
    isBelow: (root, path) => path === root || path.startsWith(`${root}/`),
  }).mayWrite({
    tenant,
    line: at.line,
    source: {} as never,
    paths: PATHS,
    isLet: options.isLet ?? false,
  })

it('lets a line write in the source what the file tool of its session would write there without asking', async () => {
  expect(await mayWrite({})).toEqual({ kind: 'allowed' })
  for (const stands of ['asks', 'denied', 'partly'])
    expect(await mayWrite({ stands })).toEqual({ kind: 'denied', paths: PATHS })
})

it('asks a person no more who let it land, and allows nothing that is not allowed', async () => {
  const let_ = async (stands: string) => (await mayWrite({ stands, isLet: true })).kind
  expect([await let_('asks'), await let_('reviews')]).toEqual(['allowed', 'allowed'])
  expect([await let_('denied'), await let_('partly')]).toEqual(['denied', 'denied'])
})

it('names the paths that are only read, but not those below that may be written', async () => {
  const onlyRead = [{ root: '/shop/src', but: ['/shop/src/gen'] }]
  expect(await mayWrite({ onlyRead })).toEqual({ kind: 'denied', paths: [PATHS[0]] })
})

it('judges nothing while the session, its gate or the source cannot be told', async () => {
  for (const options of [
    { line: { kind: 'unavailable' } },
    { stands: 'unavailable' },
    { root: null },
  ])
    expect(await mayWrite(options)).toMatchObject({ kind: 'unavailable' })
})
