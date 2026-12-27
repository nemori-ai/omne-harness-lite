import type { SessionId } from '@omne-harness/session-contract'
import {
  conventionName,
  relativePath,
  type ConventionsHere,
} from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import {
  workspaceConventionsBlock,
  type ConventionsBlockPorts,
} from '../../../src/rows/workspace/conventions-block.ts'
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

function blockOf(
  instances: readonly ReturnType<typeof id>[] | null,
  read: Awaited<ReturnType<NonNullable<ReturnType<ConventionsBlockPorts['conventions']>>['read']>>,
) {
  const asked: unknown[] = []
  const block = workspaceConventionsBlock({
    conventions: () => ({
      async read({ principal }, { instance }, lookedAt) {
        asked.push([principal, instance, lookedAt])
        return read
      },
    }),
    attached: async () =>
      instances === null ? null : { principal: 'session', instances, directory: undefined },
    named: () => ({ skill: () => true, tool: () => true }),
    inTime: async (_tenant, work) => work,
  })
  return { read: () => block.read(at, {} as never), asked }
}

it('asks of each instance the session works in, once, as the session', async () => {
  const { read, asked } = blockOf([id('a'), id('b'), id('a')], DECLARED)
  expect(await read()).toMatchObject({ directories: [{ workspace: 'a' }, { workspace: 'b' }] })
  expect(asked).toEqual([
    ['session', id('a').instance, []],
    ['session', id('b').instance, []],
  ])
})

it('has nothing where the session works in no workspace, and is not read where that cannot be told', async () => {
  expect(await blockOf([], DECLARED).read()).toBeNull()
  expect(await blockOf(null, DECLARED).read()).toBeUndefined()
  expect(await blockOf([id('a')], { kind: 'unavailable', diagnostic: 'x' }).read()).toBeUndefined()
})
