import type { Preview } from '@omne-harness/im-contract'
import {
  type ReleaseDescription,
  type ToolReleaseDescriber,
  type ToolReleaseTargeter,
} from '@omne-harness/tool-contract'
import { z } from 'zod'
import { imReleaseSourceOf } from './port.ts'
import { tree, type ImArguments } from './protocol.ts'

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

type Asked = Parameters<ToolReleaseDescriber<ImArguments>>[0]
async function previewOf({ arguments: args, signal }: Asked): Promise<Preview> {
  const source = imReleaseSourceOf(signal)
  const im = source?.im()
  if (source === undefined || im === undefined) throw new Error('the IM is away')
  if (args.command !== 'send' && args.command !== 'follow')
    throw new Error(`no release of ${args.command} is described`)
  const { text } = args.params
  const said =
    args.command === 'send'
      ? { text, target: args.params.to }
      : { text, exchange: args.params.exchange }
  const read = await im.preview(source.tenant, said)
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
  return {
    title: asked.arguments.command === 'send' ? '替你跟同事说一句' : '接着回同事一句',
    rows: rowsOf(preview, cut),
    typed: tree({ to, outside, answers, text }),
  } satisfies ReleaseDescription
}

/** Always allowed is said of one person or one group, by its id: a name may be somebody else's too. */
export const messageTarget: ToolReleaseTargeter<ImArguments> = async asked => {
  const { arguments: args } = asked
  if (args.command !== 'send') return { kind: 'none' }
  const { to } = args.params
  const preview = await previewOf(asked).catch(() => null)
  return preview === null
    ? { kind: 'unavailable', reason: 'whom this goes to cannot be told now' }
    : {
        kind: 'target',
        key: `${preview.account}/${'person' in to ? `person/${to.person}` : `group/${to.group}`}`,
        rows: [{ label: '发给', value: whom(preview) }],
      }
}
