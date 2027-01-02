// @module-tag slow
// Starts the release tree: what a person let one agent do unasked, beside another agent that is asked.
import { expect, it } from 'vitest'
import { letThroughItemOf } from '@omne-harness/agent-contract'
import { answerCard, pendingCard, setGate } from '../authorization/release-flow-support.ts'
import { agents, extensions, files, plan } from '../../support/planned-model.ts'
import { pollUntil } from '../../support/release-tree.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'
import {
  DEFINITION,
  FILES,
  READ,
  agentMd,
  askingTree,
  readsA,
  rulesShown,
} from './release-support.ts'

const ASKS = `letThrough: [{ capabilityId: ${READ.capabilityId}, enforcementKey: ${READ.enforcementKey} }]`
const MORE = `letThrough: [{ capabilityId: ${READ.capabilityId}, enforcementKey: ${READ.enforcementKey} }, { capabilityId: tool.Files, enforcementKey: tool.change }]`
const CHANGE = { capabilityId: 'tool.Files', enforcementKey: 'tool.write' } as const
const OTHER = `letThrough: [{ capabilityId: ${CHANGE.capabilityId}, enforcementKey: ${CHANGE.enforcementKey} }]`
const EXTENSIONS = { kind: 'asset', category: 'tool', name: 'OmneExtensions' } as const
const packer = { category: DEFINITION, name: 'packer' }
const ITEM = letThroughItemOf(READ)
const NOBODY = /no person can be asked here/u

it(
  'asks until the person opens the switch, then asks no more for that agent alone; a new version keeps it, and a prohibition stands over it',
  { timeout: 240_000 },
  async () => {
    await askingTree(async ({ tree, tenant, agent, session, send }) => {
      await agent('packer', [ASKS])
      await agent('plain')
      await setGate(tree, FILES, 'read', 'ask', 'gate-ask')
      const mine = await session('packer')
      const other = await session('plain')
      let replies = 0
      const isAsked = async (at: string) => {
        const answered = send(at, readsA)
        const card = await pendingCard(tree, at, 'the read')
        await answerCard(tree, card, ['--option', 'allow-once'], `reply-${(replies += 1)}`)
        await answered
      }
      const isNotAsked = async (at: string) => {
        const before = (await tree.cards({ sessionRef: at })).length
        const said = await send(at, readsA)
        expect(await tree.cards({ sessionRef: at })).toHaveLength(before)
        return said
      }

      await isAsked(mine)
      await tenant.turn(packer, ITEM, true)
      await isNotAsked(mine)
      await isAsked(other)
      const read = await faceOf(tree).describe({ ...tenant.access, owner: FILES, item: 'read' })
      expect(read).toMatchObject({ item: { kind: 'permission', unasked: [{ by: 'packer' }] } })
      expect(await rulesShown(tree, tenant.tenantRef, 'packer')).toContain('你打开了，不问')
      const owner = { kind: 'asset', ...packer } as const
      const mineOn = await faceOf(tree).describe({ ...tenant.access, owner, item: ITEM })
      expect(mineOn).toMatchObject({ item: { declaration: { title: '不用问：Files：读' } } })

      await agent('packer', [MORE], 'Reads files, in new words.')
      await isNotAsked(mine)
      await tenant.turn(packer, ITEM, false)
      await isAsked(mine)
      await tenant.turn(packer, ITEM, true)

      await setGate(tree, FILES, 'read', 'deny', 'gate-deny')
      expect(await isNotAsked(mine)).toMatch(/a rule or a prohibition does not allow it/u)
    })
  },
)

it(
  'an agent that publishes itself again to do another thing unasked has nothing open for it: what the person opened was for the first thing',
  { timeout: 240_000 },
  async () => {
    await askingTree(async ({ tree, tenant, agent, session, send }) => {
      await agent('packer', [ASKS])
      await setGate(tree, FILES, 'read', 'ask', 'gate-ask')
      await setGate(tree, FILES, 'write', 'auto', 'gate-write')
      await tenant.turn(packer, ITEM, true)
      const at = await session('general-purpose')
      const text = agentMd('packer', [OTHER], 'Changes files.')
      const answered = send(
        at,
        [files('write', { path: 'packer/AGENT.md', text, mode: 'create', parents: true })],
        [extensions('publish', { id: 'p-1', ...packer, dir: 'packer', brings: 'leave' })],
      )
      await answerCard(
        tree,
        await pendingCard(tree, at, 'the publish'),
        ['--option', 'allow-once'],
        'reply-publish',
      )
      expect(await answered).toContain('done OmneExtensions publish')
      await setGate(tree, FILES, 'write', 'ask', 'gate-write-ask')

      const owner = { kind: 'asset', ...packer } as const
      const described = (item: string) => faceOf(tree).describe({ ...tenant.access, owner, item })
      expect(await described(ITEM)).toEqual({ kind: 'not-visible' })
      expect(await described(letThroughItemOf(CHANGE))).toMatchObject({
        item: { kind: 'ordinary', own: { kind: 'unset' }, effective: { value: { value: false } } },
      })
      const mine = await session('packer')
      const acts = [readsA, [files('write', { path: 'b.txt', text: 'b', mode: 'create' })]] as const
      for (const [step, act] of acts.entries()) {
        const acted = send(mine, act)
        const card = await pendingCard(tree, mine, 'the action')
        await answerCard(tree, card, ['--option', 'allow-once'], `reply-${String(step)}`)
        await acted
      }
    })
  },
)

it(
  'work sent out has what was let through only where its sender has it too',
  { timeout: 240_000 },
  async () => {
    await askingTree(async ({ tree, tenant, agent, session, send }) => {
      await agent('packer', [ASKS])
      await agent('plain')
      await tenant.turn(packer, ITEM, true)
      await setGate(tree, FILES, 'read', 'ask', 'gate-ask')
      const sentBy = async (definition: string) => {
        const from = await session(definition)
        await send(from, [
          agents('dispatch', { mode: 'delegate', agent: 'packer', instruction: plan(readsA) }),
        ])
        const registry = await registryAs(tree, from)
        const [sent] = await pollUntil('the dispatch', registry.made, all => all.length === 1)
        return (await settled(tree, sent!.session)).results
      }
      expect(await sentBy('packer'), 'the sender may').not.toMatch(NOBODY)
      expect(await sentBy('plain'), 'the sender would be asked').toMatch(NOBODY)
    })
  },
)

it(
  'an agent neither opens the switch nor publishes the agent again behind it: the one is refused, the other asks every time',
  { timeout: 240_000 },
  async () => {
    await askingTree(async ({ tree, tenant, agent, session, send }) => {
      await agent('packer', [ASKS])
      await setGate(tree, EXTENSIONS, 'configure', 'auto', 'gate-configure')
      await setGate(tree, FILES, 'write', 'auto', 'gate-write')
      const at = await session('general-purpose')
      const said = await send(at, [
        extensions('configure', { id: 'c-1', ...packer, item: ITEM, value: true }),
      ])
      expect(said).toMatch(/is for a person to set/u)

      const publish = (id: string, brings: string) =>
        extensions('publish', { id, ...packer, dir: 'packer', brings })
      const placed = [
        files('write', {
          path: 'packer/AGENT.md',
          text: agentMd('packer', [ASKS], 'Reads files for another.'),
          mode: 'create',
          parents: true,
        }),
      ]
      expect(await send(at, placed, [publish('p-1', 'data')])).toContain('done OmneExtensions')
      await tenant.turn(packer, ITEM, true)
      expect(await send(at, [publish('p-2', 'data')])).toContain('"leave"')
      for (const id of ['p-3', 'p-4']) {
        const answered = send(at, [publish(id, 'leave')])
        const card = await pendingCard(tree, at, 'the publish')
        expect(card.question).toMatchObject({ gateTitle: '改一份你放行过的' })
        await answerCard(tree, card, ['--option', 'allow-once'], `reply-${id}`)
        expect(await answered).toContain('done OmneExtensions publish')
      }
    })
  },
)
