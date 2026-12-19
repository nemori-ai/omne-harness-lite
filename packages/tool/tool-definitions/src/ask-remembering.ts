import type { ToolDecision, ToolSettingsDeclaration } from '@omne-harness/tool-contract'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { rememberedAnswersSchema, type FormState, type Remembered } from './ask-form.ts'
import { keptLines, toRemember } from './ask-result.ts'
import { browserKeepingOf } from './browser-keeping.ts'
import { contextPort } from './context-port.ts'
import { adoption as vocabulary, tree } from './protocol.ts'

/** The plain answers a tenant had Ask remember, by field name: read when a form offers to remember, written when the person ticks it. */
export type AskRememberingPort = Readonly<{
  answers(): Promise<Readonly<Record<string, string>> | 'unavailable'>
  keep(values: Readonly<Record<string, string>>): Promise<'remembered' | 'not-remembered'>
}>

const port = contextPort<AskRememberingPort>()

export function askRememberingOf(
  context: ToolExecutionContext | ToolSegmentContext,
): AskRememberingPort | undefined {
  return port.of(context)
}

export function attachAskRemembering(
  scope: ToolExecutionScope,
  value: AskRememberingPort,
): ToolExecutionScope {
  return port.attach(scope, value)
}

/** The tenant setting that keeps the plain answers a person chose to remember. */
export const ASK_REMEMBERED_ANSWERS = 'rememberedAnswers'
export const askSettings: ToolSettingsDeclaration = {
  schema: {
    vocabulary,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: { [ASK_REMEMBERED_ANSWERS]: rememberedAnswersSchema },
    }),
    descriptions: [
      {
        path: ASK_REMEMBERED_ANSWERS,
        text: 'The plain values a person chose to remember on a form, by field name.',
      },
    ],
  },
  defaults: tree({}),
  items: [
    {
      path: [ASK_REMEMBERED_ANSWERS],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '记住的答复',
        description:
          '填表时你勾了「记住」的值，按字段名记。agent 之后用表单要同名的字段时，不再问你。加密的值不在这里，它们按网站记在浏览器名下。',
        impact: 'The next form that offers to remember fills these fields without asking.',
        clear: 'Clearing makes the next form ask for every field again.',
        adoption: 'next-read',
      },
    },
  ],
}

/** What was remembered for a form that offers to remember; what cannot be read is asked. */
export async function rememberedFor(
  site: string | null,
  context: ToolSegmentContext,
): Promise<Remembered> {
  const plain = await askRememberingOf(context)?.answers()
  const kept = site === null ? undefined : await browserKeepingOf(context)?.remembered(site)
  return {
    plain: new Map(plain === undefined || plain === 'unavailable' ? [] : Object.entries(plain)),
    secret: new Map(
      kept === undefined || kept === 'unavailable'
        ? []
        : kept.map(each => [each.name, each.reference]),
    ),
  }
}

/** Keeps what the person ticked to remember on the form, and says which names a later form fills. */
export async function keptFor(
  form: FormState,
  response: ToolDecision<unknown>,
  context: ToolSegmentContext,
): Promise<readonly string[]> {
  const wanted = toRemember(form, response)
  if (wanted === undefined) return []
  const site = form.destination
  const plain = wanted.filter(each => !each.secret)
  const secret = wanted.filter(each => each.secret)
  const keptPlain =
    plain.length === 0 ||
    (await askRememberingOf(context)?.keep(
      Object.fromEntries(plain.map(each => [each.name, each.value])),
    )) === 'remembered'
  const keptSecret =
    secret.length === 0 ||
    (site !== null &&
      (await browserKeepingOf(context)?.remember(
        site,
        secret.map(({ name, value }) => ({ name, value: { kind: 'secret', reference: value } })),
      )) === 'remembered')
  const kept = (each: (typeof wanted)[number]) => (each.secret ? keptSecret : keptPlain)
  return keptLines(
    wanted.filter(kept).map(each => each.name),
    wanted.filter(each => !kept(each)).map(each => each.name),
  )
}
