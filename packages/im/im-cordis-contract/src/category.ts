import { createHash } from 'node:crypto'
import {
  readBodyText,
  readSnapshot,
  refusal,
  type CategoryDisplay,
  type JsonValue,
  type SyncBodyContract,
} from '@omne-harness/assets'
import type { PlatformView } from '@omne-harness/im-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { SettingDefinitions } from '@omne-harness/settings'
import type { Shape } from '@omne-harness/shape'
import { z } from 'zod'
import { IM_ACCOUNT_CATEGORY, IM_ACCOUNT_KEYS } from './accounts.ts'

/** The setting that says what the colleagues call the person: the assistant names itself by it. */
export const PERSON_ITEM = 'person'
const PLATFORM_ITEM = 'platform'
const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 12,
  maxItems: 256,
  maxMembers: 256,
  maxStringLength: 4_096,
  maxNumberLength: 32,
}

const name = /^[a-zA-Z][a-zA-Z0-9-]{0,63}$/u
const said = z.string().min(1).max(200)
const credentialSchema = z.strictObject({
  item: z
    .string()
    .regex(name)
    .refine(item => item !== PERSON_ITEM && item !== PLATFORM_ITEM),
  title: said,
  hint: z.string().max(200),
})
export const imAccountSchema = z.strictObject({
  platform: z.string().regex(name),
  title: said,
  options: z.record(z.string().regex(name), z.string().max(500)),
  credentials: z.array(credentialSchema).max(8),
})
export type ImAccount = z.output<typeof imAccountSchema>

const documentOf = (value: unknown): JsonValue => {
  const read = readBodyText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new TypeError(`an account is not a document: ${read.kind}`)
  return read.value
}
const parsed = (body: JsonValue | undefined) =>
  imAccountSchema.safeParse(body === undefined ? undefined : JSON.parse(writeJsonText(body)))
export const readImAccount = (body: JsonValue | undefined): ImAccount | undefined =>
  parsed(body).data

/** An account of a platform as it is made for a person to fill in: no key is ever written in it. */
export const newImAccount = ({ platform, form }: PlatformView): JsonValue =>
  documentOf({
    platform,
    title: form.title,
    options: {},
    credentials: form.keys,
  })

const text = { kind: 'text' } as const
const bodyShape: Shape = {
  kind: 'object',
  says: 'one account of an IM',
  fields: {
    platform: { shape: text, says: 'the key of the platform on im.providers' },
    title: { shape: text, says: 'what a person calls the platform' },
    options: {
      shape: { kind: 'record', value: text },
      says: 'what that platform reads besides its keys',
    },
    credentials: {
      says: 'the keys the person fills in; none is ever written here',
      shape: {
        kind: 'array',
        max: 8,
        item: {
          kind: 'object',
          fields: {
            item: { shape: text, says: 'the name of the setting' },
            title: { shape: text, says: 'what the platform calls that key' },
            hint: { shape: text, says: 'how to tell it from the others, such as how it begins' },
          },
        },
      },
    },
  },
}

export const imAccountDisplay: CategoryDisplay = Object.freeze({
  title: 'IM 账号',
  summary: '助理在公司 IM 里用的账号：哪一家，要填哪几把密钥。',
  when: '想让助理在公司 IM 里替你问同事时，接一份；在「IM」一页点「接上」最省事。',
  trial: '填上称呼和密钥，「IM」一页写着「连着」，就是接上了。',
  creation: '一份数据：用哪一家、要人填的密钥叫什么。',
  authoring: [
    'An account is data, not a directory. Publish with data, whole and minimal:',
    '{"platform":"slack","title":"Slack","options":{},"credentials":[{"item":"botToken","title":"Bot User OAuth Token","hint":"xoxb-"}]}',
    'platform names the entry on im.providers that carries it; credentials are the keys that entry asks for.',
    'The keys themselves are never written here: the person fills them in on the 资产 page.',
    'One account of a platform is used at a time: with two switched on, neither is.',
  ].join('\n'),
})

const presentation = (title: string, description: string, clear: string) => ({
  title,
  description,
  impact: '填好就重新连一次。',
  clear,
  adoption: 'next-read' as const,
})
function settingsOf(account: ImAccount, named: string, assetRef: string): SettingDefinitions {
  const groups = [
    {
      id: 'account',
      parentId: null,
      title: account.title,
      description: '接上它要的几样。',
      order: 0,
    },
  ]
  const ordinary = {
    groupId: 'account',
    category: 'binding' as const,
    merge: 'override' as const,
    sensitivity: 'ordinary' as const,
  }
  const items = [
    {
      ...ordinary,
      id: PERSON_ITEM,
      presentation: presentation(
        '同事怎么称呼你',
        '助理开口时会说自己是「某某的助理」，这里填的就是「某某」。',
        '清掉之后助理不再连着，要重新填。',
      ),
      valueSchema: { type: 'string', minLength: 1, maxLength: 40 },
      default: { kind: 'absent' as const },
    },
    {
      ...ordinary,
      id: PLATFORM_ITEM,
      presentation: {
        ...presentation('哪一家', '这份账号用在哪一家，定了不改。', '不变。'),
        enumLabels: [
          { value: account.platform, title: account.title, description: '这份账号用的就是它。' },
        ],
      },
      valueSchema: { type: 'string', enum: [account.platform] },
      default: { kind: 'value' as const, value: account.platform },
    },
    ...account.credentials.map(({ item, title, hint }) => ({
      ...ordinary,
      id: item,
      presentation: presentation(
        title,
        hint === '' ? '只在本机保管，不进对话。' : `以 ${hint} 开头。只在本机保管，不进对话。`,
        '清掉之后助理不再连着，要重新填。',
      ),
      valueSchema: { type: 'string' },
      default: { kind: 'absent' as const },
      sensitivity: 'secret' as const,
    })),
  ]
  const version = createHash('sha256').update(JSON.stringify({ groups, items })).digest('hex')
  return { providerId: assetRef, definitionId: named, version, groups, items }
}

export function imAccountBodyContract(): SyncBodyContract {
  const typed = (body: JsonValue): ImAccount => {
    const account = readImAccount(body)
    if (account === undefined) throw new TypeError('not an account of an IM')
    return account
  }
  return {
    category: IM_ACCOUNT_CATEGORY,
    keys: IM_ACCOUNT_KEYS,
    shape: bodyShape,
    schema: documentOf({
      kind: 'im-account',
      platform: 'string',
      title: 'string',
      options: 'record of strings',
      credentials: [{ item: 'string', title: 'string', hint: 'string' }],
    }),
    judge: value =>
      parsed(readSnapshot(value)).success ? { ok: true } : refusal('invalid-im-account'),
    deriveDeclarations(body) {
      typed(body)
      return { entries: [] }
    },
    references(body) {
      typed(body)
      return []
    },
    settings: (body, context) =>
      settingsOf(typed(body), context!.capabilityName!, context?.assetRef ?? IM_ACCOUNT_CATEGORY),
    summarize(body, context) {
      const { title, credentials } = typed(body)
      return {
        title: context!.capabilityName!,
        description: `${title} 上的账号`,
        facts: [{ name: '要填的密钥', text: credentials.map(each => each.title).join('、') }],
      }
    },
  }
}
