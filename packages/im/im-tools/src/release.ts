import { targetKey, type ImExchanges, type Preview, type Target } from '@omne-harness/im-contract'
import {
  type ReleaseDescription,
  type ReleaseRow,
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
  /** There for what was made, and not for a message: the files that go with it, and whether what it changed in its copy lands. */
  files: z.array(z.string()).optional(),
  lands: z.literal(true).optional(),
})
const { $schema: _dialect, ...schema } = z.toJSONSchema(typedSchema) as Record<string, unknown>
export const imMessageSchema = tree(schema)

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

type Typed = z.infer<typeof typedSchema>
const rowsOfMade = (
  { files = [], lands, ...made }: Typed,
  shows: (text: string) => string,
): readonly ReleaseRow[] => [
  { label: '交给', value: whom(made) },
  { label: '他要的', value: shows(made.answers ?? '') },
  { label: '交出去的', value: shows(made.text) },
  ...(files.length === 0
    ? []
    : [{ label: '附件，要你自己给他', value: files.map(name => name.slice(0, 200)) }]),
  { label: '放行之后', value: '由替你答话的助理转述给他，收不回来' },
  ...(lands === true ? [{ label: '它改的文件', value: '跟着合进给他们看的工作区' }] : []),
]
const rowsOf = (preview: Typed, shows: (text: string) => string): readonly ReleaseRow[] =>
  preview.files === undefined ? rowsOfMessage(preview, shows) : rowsOfMade(preview, shows)
const rowsOfMessage = (preview: Typed, shows: (text: string) => string): readonly ReleaseRow[] => [
  { label: '发给', value: whom(preview) },
  ...(preview.answers === null ? [] : [{ label: '在回', value: shows(preview.answers) }]),
  { label: '要说的', value: shows(preview.text) },
  { label: '发出去之后', value: '收不回来' },
]
/** The same card where there is nothing to open: every word of what would go; null where it is not known whole. */
export function messageWords(typed: string | undefined): string | null {
  try {
    const preview = typedSchema.parse(JSON.parse(typed ?? ''))
    if ((preview.files ?? []).length > 0) return null
    return rowsOf(preview, text => text)
      .map(
        ({ label, value }) => `${label}：${typeof value === 'string' ? value : value.join('、')}`,
      )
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

/** The person reads what was made before anybody else does: for whom, what was wanted, every word, and what goes with it. */
export const describeGive: ToolReleaseDescriber<ImArguments> = async ({
  arguments: args,
  signal,
}) => {
  const source = imReleaseSourceOf(signal)
  const im = source?.im()
  const session = await source?.session()
  if (args.command !== 'give' || source === undefined || im === undefined || session === undefined)
    throw new Error('what is handed over cannot be told now')
  const read = await im.previewGive(source.tenant, session)
  if (read.kind !== 'done') throw new Error(`for whom this is cannot be told: ${read.kind}`)
  const { text, files = [] } = args.params
  const typed = {
    to: read.value.to,
    outside: read.value.outside,
    answers: read.value.wanted,
    text,
    files,
    ...(read.value.lands ? { lands: true as const } : {}),
  }
  return { title: '把做好的交给同事', rows: rowsOf(typed, cut), typed: tree(typed) }
}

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
