import { expect, it } from 'vitest'
import type { MentionThing, SessionId } from '@omne-harness/session-contract'
import {
  createWorld,
  DEFINITION,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })
const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')
const ASKED = { opening: 'o-1', words: 'cart', recent: [], used: [] } as const
const CART: MentionThing = {
  identity: '["workspace","wsp_1","wsi_1","src/cart.ts"]',
  version: null,
  shown: '@cart.ts',
  name: 'cart.ts',
  kind: '文件',
  icon: 'file',
  directory: 'src',
  workspace: 'shop',
  match: 'name-start',
  why: null,
  opens: false,
  isIgnored: false,
  isLink: false,
}

async function created(world: World) {
  const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
    createCallId: 'create-1',
    definition: DEFINITION,
    purpose: 'hello',
  })
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

const search = (world: World, session: string, asked: object = {}, who = ALICE) =>
  ops(world)['search-mentions'](as(loginIdentity(who)), {
    tenant: ALICE.tenant,
    session,
    ...ASKED,
    ...asked,
  })
const locate = (world: World, session: string, who = ALICE) =>
  ops(world)['locate-mention'](as(loginIdentity(who)), {
    tenant: ALICE.tenant,
    session,
    at: { path: '/srv/shop/src/cart.ts' },
  })

it('gives of each source what it found, each thing with all a mention of it takes', async () => {
  const world = createWorld()
  const session = await created(world)
  world.holdMentions({
    find: {
      kind: 'found',
      sources: [
        {
          source: 'things',
          title: 'Things',
          icon: 'folder',
          answer: {
            kind: 'found',
            things: [CART],
            unattached: [
              {
                thing: { ...CART, name: 'notes' },
                attach: { workspace: 'wsp_2', instance: 'wsi_2' },
                holds: 'cart.md',
              },
            ],
            missing: [{ name: 'docs', reason: 'moved' }],
            end: { kind: 'more', after: 'p-2', stopped: 'page' },
          },
        },
        {
          source: 'slow',
          title: 'Slow',
          icon: 'file',
          answer: { kind: 'unavailable', why: 'late' },
        },
      ],
    },
  })
  const answer = await search(world, session, { within: { source: 'things', identity: 'src' } })
  if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
  const { isIgnored: _ignored, isLink: _link, ...thing } = CART
  const shown = { ...thing, source: 'things', ignored: false, link: false }
  expect(answer.body.sources).toEqual([
    {
      source: 'things',
      title: 'Things',
      icon: 'folder',
      answer: {
        kind: 'found',
        things: [shown],
        unattached: [
          {
            thing: { ...shown, name: 'notes' },
            attach: { workspace: 'wsp_2', instance: 'wsi_2' },
            holds: 'cart.md',
          },
        ],
        missing: [{ name: 'docs', reason: 'moved' }],
        end: { kind: 'more', after: 'p-2', stopped: 'page' },
      },
    },
    {
      source: 'slow',
      title: 'Slow',
      icon: 'file',
      answer: { kind: 'unavailable', why: 'late' },
    },
  ])
  expect(world.mentionCalls[0]).toMatchObject({
    access: { tenant: ALICE.tenant, session },
    asked: { ...ASKED, within: { source: 'things', identity: 'src' }, from: null },
  })
})

it('tells which thing is at a path, or that none is', async () => {
  const world = createWorld()
  const session = await created(world)
  expect(await locate(world, session)).toEqual({ outcome: 'succeeded', body: { thing: null } })
  world.holdMentions({
    locate: { kind: 'located', found: { source: 'things', thing: { ...CART, version: 'v-1' } } },
  })
  expect(await locate(world, session)).toMatchObject({
    outcome: 'succeeded',
    body: { thing: { source: 'things', identity: CART.identity, version: 'v-1' } },
  })
})

it('looks for nobody who may not read the session, and answers of it as of one that is not there', async () => {
  const world = createWorld()
  const session = await created(world)
  const denied = await search(world, session, {}, BOB)
  expect(denied.outcome).toBe('denied')
  expect(await search(world, 'session-x', {}, BOB)).toEqual(denied)
  expect((await locate(world, session, BOB)).outcome).toBe('denied')
  const strange = await search(world, 'session-x')
  expect(strange.outcome).not.toBe('succeeded')
  expect(await locate(world, 'session-x')).toEqual(strange)
  expect(world.mentionCalls).toEqual([])
})

it('says that it cannot tell where nothing can look', async () => {
  const world = createWorld()
  const session = await created(world)
  world.holdMentions({ find: { kind: 'unavailable' }, locate: 'throw' })
  expect((await search(world, session)).outcome).toBe('basis-unavailable')
  expect((await locate(world, session)).outcome).toBe('basis-unavailable')
  world.holdMentions({ find: 'throw', locate: { kind: 'unavailable' } })
  expect((await search(world, session)).outcome).toBe('basis-unavailable')
  expect((await locate(world, session)).outcome).toBe('basis-unavailable')
  world.remove('mentions')
  expect((await search(world, session)).outcome).toBe('basis-unavailable')
})
