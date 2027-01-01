import { Context, Service } from '@deepseek-ai/cordis'
import { assetPublishingKey } from '@omne-harness/assets-cordis-contract'
import type { ImAccounts, ImBriefs, ImExchanges } from '@omne-harness/im-contract'
import { readImAccount } from '@omne-harness/im-cordis-contract'
import { ImExchangesService } from '@omne-harness/im-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { beforeEach, expect, it } from 'vitest'
import type { ImHost } from '../src/host.ts'
import { accountMaking } from '../src/making.ts'

const text = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const read = tenantCodec.parse(text)
if (!read.ok) throw new Error('no tenant')
const tenant = read.value

let published: { principal: unknown; operationId: string; content: { body: never } }[]
let outcome: string
let standing: string
let held: { account: string; platform: string; standing: null }[] | null
beforeEach(() => {
  published = []
  outcome = 'published'
  standing = 'absent'
  held = []
})

async function making() {
  const root = new Context()
  class Im extends ImExchangesService {
    readonly exchanges = {} as ImExchanges
    readonly briefs = {} as ImBriefs
    readonly accounts: ImAccounts = {
      list: async () => (held === null ? { kind: 'unavailable' } : { kind: 'read', value: held }),
      platforms: () => [
        {
          platform: 'slack',
          hearsUnaddressed: true,
          form: {
            title: 'Slack',
            keys: [{ item: 'botToken', title: 'Bot', hint: 'xoxb-' }],
            steps: [],
          },
        },
      ],
    }
  }
  class Publishing extends Service {
    static readonly provide = assetPublishingKey
    constructor(ctx: Context) {
      super(ctx, assetPublishingKey)
    }
    async publish(request: never) {
      published.push(request)
      return { kind: outcome }
    }
  }
  await root.plugin(Im)
  await root.plugin(Publishing)
  const host = { assets: () => ({ describe: async () => ({ kind: standing }) }) }
  const { make } = accountMaking(root, host as unknown as ImHost)
  return make({ tenant, subject: 'wang', platform: 'slack', operation: 'op-1' })
}

it('publishes an account that asks for what the platform needs, as the person who asked, without a key in it', async () => {
  expect(await making()).toEqual({ kind: 'made', account: 'slack' })
  const [request] = published
  expect(request).toMatchObject({ principal: 'wang', operationId: 'op-1' })
  expect(readImAccount(request?.content.body)).toEqual({
    platform: 'slack',
    title: 'Slack',
    options: {},
    credentials: [{ item: 'botToken', title: 'Bot', hint: 'xoxb-' }],
  })
})

it('gives back the one there is, under whatever name, and one that is switched off; neither is written over', async () => {
  held = [{ account: '公司的', platform: 'slack', standing: null }]
  expect(await making()).toEqual({ kind: 'made', account: '公司的' })
  held = []
  standing = 'asset'
  expect(await making()).toEqual({ kind: 'made', account: 'slack' })
  expect(published).toEqual([])
})

it.each([
  ['denied', 'denied'],
  ['unknown', 'unknown'],
  ['invalid', 'unavailable'],
])('a publish that is %s is %s', async (kind, answer) => {
  outcome = kind
  expect(await making()).toEqual({ kind: answer })
})

it('makes nothing where what the tenant holds cannot be told', async () => {
  held = null
  expect(await making()).toEqual({ kind: 'unavailable' })
  held = []
  standing = 'denied'
  expect(await making()).toEqual({ kind: 'denied' })
  expect(published).toEqual([])
})
