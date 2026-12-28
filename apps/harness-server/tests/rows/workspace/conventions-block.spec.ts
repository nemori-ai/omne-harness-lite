import type { SessionId } from '@omne-harness/session-contract'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import {
  conventionName,
  relativePath,
  type ConventionsHere,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import {
  inTimeOf,
  workspaceConventionsBlock,
  type ConventionsBlockPorts,
} from '../../../src/rows/workspace/conventions-block.ts'
import { conventionsToldReader } from '../../../src/rows/workspace/telling-conventions.ts'
import type { TenantIndependentSettingsService } from '../../../src/rows/governance/independent-settings-service.ts'
import { fixtureTenant } from '../../entry/support.ts'

const at = { principal: 'coordinator', tenant: fixtureTenant('a'), session: 'ses_1' as SessionId }
const id = (letter: string) => ({
  workspace: 'wsp_0000000000000000000000000a',
  instance: `wsi_${letter.repeat(26)}`,
  name: letter,
})
const DECLARED: ConventionsHere = {
  kind: 'read',
  declared: {
    kind: 'read',
    directories: [
      {
        path: relativePath('docs')!,
        isThere: true,
        writtenIn: 'shared',
        standing: { kind: 'not-installed', convention: conventionName('vault')!, isThere: true },
        stocked: null,
      },
    ],
    total: 1,
  },
  proposed: [],
}

type Read = Awaited<
  ReturnType<NonNullable<ReturnType<ConventionsBlockPorts['conventions']>>['read']>
>

function blockOf(
  instances: readonly ReturnType<typeof id>[] | null,
  read: Read | Promise<Read>,
  inTime: ConventionsBlockPorts['inTime'] = async (_tenant, work) => work,
  isTold: ConventionsBlockPorts['isTold'] = async () => true,
) {
  const asked: unknown[] = []
  const block = workspaceConventionsBlock({
    isTold,
    conventions: () => ({
      async read({ principal }, { instance }, lookedAt) {
        asked.push([principal, instance, lookedAt])
        return read
      },
    }),
    async attached() {
      asked.push('where it works')
      return instances === null ? null : { principal: 'session', instances, directory: undefined }
    },
    hasSkill: () => () => true,
    inTime,
  })
  return { read: () => block.read(at, {} as never), asked }
}

it('asks of each instance the session works in, once, as the session', async () => {
  const { read, asked } = blockOf([id('a'), id('b'), id('a')], DECLARED)
  expect(await read()).toMatchObject({ directories: [{ workspace: 'a' }, { workspace: 'b' }] })
  expect(asked).toEqual([
    'where it works',
    ['session', id('a').instance, []],
    ['session', id('b').instance, []],
  ])
})

it('asks nothing at all, and has no value, for a tenant that did not have its agents told', async () => {
  const inTime = () => expect.unreachable('nothing is there to wait for')
  const { read, asked } = blockOf([id('a')], DECLARED, inTime, async () => false)
  expect(await read()).toBeNull()
  expect(asked).toEqual([])
})

it('takes the setting at each step, and one that cannot be read as not turned on', async () => {
  let values: () => Promise<Record<string, unknown> | 'unknown'> = async () => ({})
  let service: object | undefined = { valuesOf: () => values() }
  const isTold = conventionsToldReader(
    () => service as Pick<TenantIndependentSettingsService, 'valuesOf'> | undefined,
  )
  const { read, asked } = blockOf([id('a')], DECLARED, undefined, isTold)
  expect(await read()).toBeNull()
  values = async () => ({ told: true })
  expect(await read()).toMatchObject({ directories: [{ path: 'docs' }] })
  asked.length = 0
  values = async () => 'unknown'
  expect(await read()).toBeNull()
  values = async () => Promise.reject(new Error('torn'))
  expect(await read()).toBeNull()
  service = undefined
  expect(await read()).toBeNull()
  expect(asked).toEqual([])
})

it('has nothing where the session works in no workspace, and is not read where that cannot be told', async () => {
  expect(await blockOf([], DECLARED).read()).toBeNull()
  expect(await blockOf(null, DECLARED).read()).toBeUndefined()
  expect(await blockOf([id('a')], { kind: 'unavailable', diagnostic: 'x' }).read()).toBeUndefined()
})

it('is not read, and holds up nothing, once a disk answers later than a step waits', async () => {
  const time = simulatedTime()
  const inTime = inTimeOf(time.source, async () => 3_000)
  const slow = blockOf([id('a')], new Promise<never>(() => undefined), inTime).read()
  let said: unknown = 'nothing yet'
  void slow.then(value => (said = value))
  await new Promise(resolve => setImmediate(resolve))
  await time.advance(2_999)
  expect(said).toBe('nothing yet')
  await time.advance(1)
  expect(await slow).toBeUndefined()
  expect(await blockOf([id('a')], DECLARED, inTime).read()).toMatchObject({
    directories: [{ path: 'docs' }],
  })
})
