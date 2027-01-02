// @module-tag slow
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  HOUSE_TOKEN,
  startHouse,
} from '../../../../../packages/im/im-contract/tests/stand-in/house.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { savedTenant } from '../../r9/support.ts'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { answeringSession, writesBrief } from './answering.ts'
import { agentThat, call, person, PERSON } from './journey.ts'

const EXAMPLE = new URL(
  '../../../../../packages/im/im-plugin/skills/connect-im/example/',
  import.meta.url,
)
type Member = { point: string; key: string }
type Manifest = { name: string; server: { members: [Member] } }
/** The example as a company would have changed it: its own host, and what else the case is about. */
function packageOf(
  host: string,
  name = 'house-chat',
  code: (text: string) => string = text => text,
) {
  const read = (file: string) =>
    readFileSync(new URL(file, EXAMPLE), 'utf8').replaceAll('chat.example.com', host)
  const manifest = JSON.parse(read('plugin.json')) as Manifest
  manifest.name = name
  return {
    manifest,
    files: () => ({ 'plugin.json': JSON.stringify(manifest), 'house.js': code(read('house.js')) }),
  }
}
const REACHES = {
  rowConfig: { im: { policy: { limits: { gatherMs: 200 }, link: { pullMs: 500, againMs: 500 } } } },
}
const stateOf = (tree: ReleaseTree, name: string) =>
  (tree.scope.get(pluginServerKey) as PluginServerService).states(savedTenant(tree.home))?.get(name)
const settles = (tree: ReleaseTree, name: string) =>
  pollUntil(
    `${name} to be loaded or not`,
    async () => stateOf(tree, name),
    state => state?.kind === 'loaded' || state?.kind === 'failed',
  )

it(
  'a chat the company wrote itself is linked by its own plugin: asked there, answered there, and goes on from where it was',
  { timeout: 400_000 },
  async () => {
    const house = await startHouse()
    const isAnswering = (asked: Asked) => asked.mentions('<brief>')
    const answering = agentThat(
      [
        () => [call('a1', 'propose', { text: '录了 46 份' })],
        () => [],
        () => [call('a2', 'propose', { text: '南京的下周一给' })],
        () => [],
      ],
      isAnswering,
    )
    const own = agentThat(
      [
        () => [call('s1', 'send', { to: { person: 'u-chen' }, text: '退货的数什么时候能给？' })],
        () => [],
        () => [],
      ],
      asked => !isAnswering(asked),
    )
    const options = {
      script: (...given: Parameters<typeof own.script>) =>
        isAnswering(given[0].asked) ? answering.script(...given) : own.script(...given),
      extraHistoryKinds: ['message.system_reminder'],
      async beforeRun(run: number) {
        if (run > 0) house.say('u-li', house.room, '那南京的呢', thread)
      },
      ...REACHES,
    }
    const ours = () => house.messages.filter(({ from }) => from === 'u-bot')
    let session = ''
    let thread = ''
    try {
      await onReleaseTreeRuns(options, [
        async tree => {
          const me = person(tree)
          const { assets, identity } = tree.clients
          const made = await uploadPlugin(
            assets,
            me.tenant,
            'house-chat',
            packageOf(house.host).files(),
          )
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          const state = await settles(tree, 'house-chat')
          expect(state?.kind, JSON.stringify(state)).toBe('loaded')
          const { platforms } = await me.accounts()
          expect(platforms.map(({ platform }) => platform).toSorted()).toEqual([
            'house-chat',
            'slack',
          ])
          await me.connects('house-chat')
          await me.fills('person', PERSON, false, 'house-chat')
          const faults = await pollUntil(
            'the token to be missed',
            async () => (await me.accounts()).accounts[0]?.faults ?? [],
            found => found.length > 0 && found.every(({ what }) => what !== 'person'),
          )
          expect(faults).toEqual([{ kind: 'key-missing', what: '令牌' }])
          const token = {
            owner: { kind: 'asset', category: 'plugin', name: 'house-chat' },
            item: 'token',
          } as const
          const before = await assets['describe-setting']({ tenant: me.tenant, ...token })
          if (before.outcome !== 'succeeded') throw new Error(before.outcome)
          const filled = await assets['set-setting']({
            tenant: me.tenant,
            ...token,
            operation: 'token',
            expectedRevision: before.body.item.revision,
            value: { kind: 'secret', secret: HOUSE_TOKEN },
          })
          expect(filled.outcome).toBe('succeeded')
          const linked = await me.stands('linked')
          expect(linked).not.toHaveProperty('boundAs')

          // A colleague is answered in their thread, by what the person read.
          await writesBrief(me, { account: 'house-chat', whom: house.room, name: '华东退货项目组' })
          thread = house.say('u-li', house.room, '@小助理 合同录到哪了').id
          session = await answeringSession(me)
          await answerCard(
            tree,
            await pendingCard(tree, session, 'the answer'),
            ['--option', 'allow-once'],
            'r1',
          )
          await pollUntil(
            'the answer',
            async () => ours(),
            all => all.length === 1,
          )
          expect(ours()[0]).toMatchObject({
            room: house.room,
            thread,
            text: expect.stringContaining('录了 46 份'),
          })

          // What the person's own conversation asked comes back to it.
          const mine = await tree.startSession('问下陈晨')
          await pollUntil(
            'the question',
            async () => ours(),
            all => all.length === 2,
          )
          house.say('u-chen', house.directWith('u-chen'), '周四能给')
          await pollUntil(
            'the answer to come back',
            async () => JSON.stringify(await historyOf(tree, mine)),
            text => text.includes('周四能给'),
          )

          // Nobody is taken for the person there, whatever they write.
          const code = await identity['begin-account-binding']({ platform: 'house-chat' })
          if (code.outcome === 'succeeded')
            house.say('u-wang', house.directWith('u-wang'), code.body.code)
          await new Promise(resolve => setTimeout(resolve, 2_000))
          const bound = await identity['list-bound-accounts']({})
          expect(bound).toMatchObject({ outcome: 'succeeded', body: { accounts: [] } })
        },
        async tree => {
          // Said while the app was off.
          await answerCard(
            tree,
            await pendingCard(tree, session, 'the answer to what was said meanwhile'),
            ['--option', 'allow-once'],
            'r3',
          )
          await pollUntil(
            'the second answer',
            async () => ours(),
            all => all.length === 3,
          )
          expect(ours()[2]).toMatchObject({ thread, text: '南京的下周一给' })
          const told = JSON.stringify(await historyOf(tree, session))
          expect(told.match(/那南京的呢/gu)).toHaveLength(1)
          expect(told.match(/合同录到哪了/gu)?.length).toBeGreaterThan(0)
        },
      ])
    } finally {
      await house.close()
    }
  },
)

it(
  'what would speak for the person is not taken from a plugin of theirs, and Slack is not taken over',
  { timeout: 300_000 },
  async () => {
    const house = await startHouse()
    try {
      await onReleaseTreeRuns({ script: agentThat([]).script, ...REACHES }, [
        async tree => {
          const me = person(tree)
          const puts = async (name: string, made: ReturnType<typeof packageOf>) => {
            const sent = await uploadPlugin(tree.clients.assets, me.tenant, name, made.files())
            expect(sent.outcome, JSON.stringify(sent)).toBe('succeeded')
            return JSON.stringify(await settles(tree, name))
          }
          const withPart = (part: string) => (text: string) =>
            text.replace('    async check(', `    ${part}: async () => ({}),\n    async check(`)
          expect(await puts('links', packageOf(house.host, 'links', withPart('connect')))).toMatch(
            /failed.*connect: a platform a tenant brings is asked with pull/u,
          )
          expect(await puts('cards', packageOf(house.host, 'cards', withPart('card')))).toMatch(
            /failed.*card: a platform a tenant brings shows no cards/u,
          )
          const over = packageOf(house.host, 'over')
          over.manifest.server.members[0].key = 'slack'
          expect(await puts('over', over)).toContain('failed')
          const { platforms } = await me.accounts()
          expect(platforms.map(({ platform, title }) => [platform, title])).toEqual([
            ['slack', 'Slack'],
          ])
        },
      ])
    } finally {
      await house.close()
    }
  },
)
