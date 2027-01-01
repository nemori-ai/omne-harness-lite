import type { ImExchanges, Preview, Target } from '@omne-harness/im-contract'
import {
  type ReleaseDescription,
  type ToolReleaseDescriber,
  type ToolReleaseTargeter,
} from '@omne-harness/tool-contract'
import { z } from 'zod'
import { imReleaseSourceOf, type ImReleaseSource } from './port.ts'
import { tree, type ImArguments, type ImCommandName } from './protocol.ts'

/** What a card shows of a message whole: what every word of it is, and to whom it goes. */
export const IM_MESSAGE_KIND = 'im.message@1'
const typedSchema = z.strictObject({
  to: z.string(),
  outside: z.boolean(),
  answers: z.string().nullable(),
  text: z.string(),
})
const { $schema: _dialect, ...schema } = z.toJSONSchema(typedSchema) as Record<string, unknown>
export const imMessageSchema = tree(schema)

/** The messages a person is asked about, by what the card is called. */
export const TITLES = {
  send: '替你跟同事说一句',
  follow: '接着回同事一句',
  reply: '自己回同事一句',
  propose: '替你回同事一句',
} as const satisfies Partial<Record<ImCommandName, string>>
type Spoken = keyof typeof TITLES
const isSpoken = (command: string): command is Spoken => command in TITLES

type Asked = Parameters<ToolReleaseDescriber<ImArguments>>[0]
async function saidIn(
  args: Asked['arguments'],
  { session }: ImReleaseSource,
): Promise<Parameters<ImExchanges['preview']>[1]> {
  switch (args.command) {
    case 'send':
      return { text: args.params.text, target: args.params.to }
    case 'follow':
      return args.params
    case 'reply':
    case 'propose': {
      const answers = await session()
      if (answers === undefined) throw new Error('which conversation asks cannot be told')
      return { ...args.params, answers }
    }
    default:
      throw new Error(`no release of ${args.command} is described`)
  }
}
async function previewOf({ arguments: args, signal }: Asked): Promise<Preview> {
  const source = imReleaseSourceOf(signal)
  const im = source?.im()
  if (source === undefined || im === undefined) throw new Error('the IM is away')
  const read = await im.preview(source.tenant, await saidIn(args, source))
  if (read.kind !== 'done') throw new Error(`what would be sent cannot be told: ${read.kind}`)
  return read.value
}

const SHOWN = 400
const cut = (text: string): string => {
  const letters = [...text]
  return letters.length <= SHOWN
    ? text
    : `${letters.slice(0, SHOWN).join('')}…（共 ${String(letters.length)} 字）`
}
const whom = ({ to, outside }: Pick<Preview, 'to' | 'outside'>): string => {
  if (!outside) return to
  return to.startsWith('#') ? `${to}（里面有公司外的人）` : `${to}（公司外的人）`
}

const rowsOf = (preview: z.infer<typeof typedSchema>, shows: (text: string) => string) => [
  { label: '发给', value: whom(preview) },
  ...(preview.answers === null ? [] : [{ label: '在回', value: shows(preview.answers) }]),
  { label: '要说的', value: shows(preview.text) },
  { label: '发出去之后', value: '收不回来' },
]
/** The same card where there is nothing to open: every word of what would go; null where it is not known whole. */
export function messageWords(typed: string | undefined): string | null {
  try {
    const preview = typedSchema.parse(JSON.parse(typed ?? ''))
    return rowsOf(preview, text => text)
      .map(({ label, value }) => `${label}：${value}`)
      .join('\n')
  } catch {
    return null
  }
}

/** The person reads whom it goes to, what it answers, and every word that will go. Where that cannot be told, there is no card to allow. */
export const describeMessage: ToolReleaseDescriber<ImArguments> = async asked => {
  const preview = await previewOf(asked)
  const { to, outside, answers, text } = preview
  const { command } = asked.arguments
  return {
    ...(isSpoken(command) ? { title: TITLES[command] } : {}),
    rows: rowsOf(preview, cut),
    typed: tree({ to, outside, answers, text }),
  } satisfies ReleaseDescription
}

/** What always allowing is kept under, for one person or one group: whoever shows it in another place names it the same. */
export const targetKey = (account: string, target: Target): string =>
  `${account}/${'person' in target ? `person/${target.person}` : `group/${target.group}`}`
function targetIn(args: Asked['arguments'], { exchange }: Preview): Target | null {
  if (args.command === 'send') return args.params.to
  if (exchange === null) return null
  if (exchange.place.kind === 'group') return { group: exchange.place.id }
  return exchange.with === null ? null : { person: exchange.with.id }
}

/** Always allowed is said of one person or one group, by its id: a name may be somebody else's too. */
export const messageTarget: ToolReleaseTargeter<ImArguments> = async asked => {
  const { command } = asked.arguments
  if (command !== 'send' && command !== 'reply') return { kind: 'none' }
  const preview = await previewOf(asked).catch(() => null)
  const target = preview && targetIn(asked.arguments, preview)
  return target === null
    ? { kind: 'unavailable', reason: 'whom this goes to cannot be told now' }
    : {
        kind: 'target',
        key: targetKey(preview!.account, target),
        rows: [{ label: '发给', value: whom(preview!) }],
      }
}
