import {
  humanInterventionProtocol,
  type HumanInterventionCardItem,
  type HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { BodyOf } from '@omne-harness/sdk/core'
import type { CliOutput, CommandEnvironment, CommandSpec, ExitCode } from './cli-types.ts'
import {
  loadLogin,
  localFailure,
  missingOption,
  serverOption,
  tenantOption,
  unrecognized,
  usageError,
  type Option,
  refusedRequest,
} from './command-support.ts'
import type { CallResult, Link } from './link.ts'
import { readOptions } from './options.ts'
import { report, type RequestEcho } from './report.ts'

type Operations = HumanInterventionProtocol['operations']
type CardState = BodyOf<Operations['list-cards']>['filter']['states'][number]
type Reply = BodyOf<Operations['submit-reply']>['reply']
type FormQuestion = Extract<HumanInterventionCardItem['card']['question'], { kind: 'form' }>
type FormField = FormQuestion['fields'][number]
type FormEntry = BodyOf<Operations['submit-form']>['fields'][number]

const DECIMAL = /^(0|[1-9][0-9]*)$/
const DEFAULT_LIMIT = 100

interface Context {
  readonly messageId: string
  readonly tenant: TenantId
  readonly newId: () => string
}

type Built = {
  readonly send: (link: Link) => Promise<CallResult>
  readonly echo: RequestEcho
}

interface HitlCommand {
  readonly name: string
  readonly accepted: readonly string[]
  readonly required: readonly string[]
  readonly switches?: readonly string[]
  readonly build: (values: Option, context: Context) => Built | undefined
  readonly cards?: (body: unknown) => readonly unknown[]
}

type Row = Readonly<{ label: string; value: string | readonly string[] }>
type GivenDetail = Readonly<{ state: 'given'; rows: readonly Row[] }>
type ReleaseQuestion = Readonly<{
  kind: 'release'
  target: Readonly<{ tool: string; command: string | null }>
  gateTitle: string
  origin?: Readonly<{ program?: true }>
  because?: string
  options: readonly Readonly<{
    id: string
    label: string
    description: string
    offered: boolean
  }>[]
  detail?: GivenDetail | Readonly<{ state: 'unavailable' }>
}>
type DetailedQuestion = Readonly<{ kind: 'question'; title: string; detail: GivenDetail }>

const questionOf = (item: unknown): unknown =>
  (item as Readonly<{ card: Readonly<{ question: unknown }> }>).card.question

function isRelease(question: unknown): question is ReleaseQuestion {
  return (question as Readonly<{ kind: string }>).kind === 'release'
}

function isDetailed(question: unknown): question is DetailedQuestion {
  const asked = question as Readonly<{ kind: string; detail?: unknown }>
  return asked.kind === 'question' && asked.detail !== undefined
}

function isForm(question: unknown): question is FormQuestion {
  return (question as Readonly<{ kind: string }>).kind === 'form'
}

const FIELD_KINDS: Readonly<Record<FormField['kind'], string>> = {
  text: '文字',
  number: '数字',
  boolean: '是或否',
  choice: '单选',
  choices: '多选',
}

function fieldLine(field: FormField): string {
  const marks = [
    FIELD_KINDS[field.kind],
    ...(field.required ? ['必填'] : []),
    ...(field.secret ? ['加密'] : []),
    ...(field.values.length === 0
      ? []
      : [`可选 ${field.values.map(value => `${value.id} ${value.label}`).join('、')}`]),
  ]
  return `  ${field.name}（${field.label}）：${marks.join('，')}`
}

function formLines(question: FormQuestion): string {
  const lines = [`表单卡：${question.title}`]
  if (question.destination !== null) lines.push(`加密的值只用在：${question.destination.origin}`)
  lines.push(...question.fields.map(fieldLine))
  if (question.remember) lines.push('可以用 --remember 让它记住这次填的值')
  if (question.options.length > 0) lines.push('另外的出路：')
  for (const option of question.options)
    lines.push(`  ${option.id} ${option.label}：${option.description}`)
  return `${lines.join('\n')}\n`
}

function releaseLines(question: ReleaseQuestion): string {
  const call = [question.target.tool, question.target.command].filter(Boolean).join(' ')
  const lines = [`放行卡：${call}`, `关口：${question.gateTitle}`]
  if (question.origin?.program === true) lines.push('来源：由程序发起')
  if (question.because !== undefined) lines.push(`为什么问你：${question.because}`)
  for (const option of question.options)
    lines.push(
      `  ${option.id} ${option.label}：${option.description}${option.offered ? '' : '（现在不能选）'}`,
    )
  const { detail } = question
  if (detail?.state === 'unavailable') lines.push('工具没能给出这次调用的详情')
  if (detail?.state === 'given') lines.push(...detailLines(detail))
  return `${lines.join('\n')}\n`
}

function detailLines(detail: GivenDetail): readonly string[] {
  return [
    '详情：',
    ...detail.rows.map(
      row => `  ${row.label}：${typeof row.value === 'string' ? row.value : row.value.join('、')}`,
    ),
  ]
}

function inquiryLines(question: DetailedQuestion): string {
  return `${[`问询卡：${question.title}`, ...detailLines(question.detail)].join('\n')}\n`
}

async function runHitl(
  command: HitlCommand,
  args: readonly string[],
  output: CliOutput,
  environment: CommandEnvironment,
): Promise<ExitCode> {
  const { name } = command
  const read = readOptions(args, {
    accepted: command.accepted,
    required: command.required,
    ...(command.switches === undefined ? {} : { switches: command.switches }),
  })
  if (read.kind === 'unrecognized') return usageError(output, unrecognized(name))
  if (read.kind === 'missing') return usageError(output, missingOption(name, read.option))
  const given = tenantOption(read.values)
  if (given === null) return usageError(output, unrecognized(name))
  const loaded = loadLogin(read.values, output, environment)
  if (loaded.kind === 'exit') return loaded.code
  const built = command.build(read.values, {
    messageId: environment.services.newId(),
    tenant: given ?? loaded.tenant,
    newId: environment.services.newId,
  })
  if (built === undefined) return usageError(output, unrecognized(name))
  const result = await built.send(loaded.link)
  if (result.kind === 'rejected') return usageError(output, refusedRequest(name, result.rejection))
  const code = report(name, result, built.echo, output)
  printCards(command, result, output)
  printRefusal(name, result, output)
  return code
}

const NO_SUCH_OPTION =
  'the card has no such option, or it cannot be chosen now; read-card gives the id of each option'

// A server of an earlier revision gives no reason; then nothing is said beyond the machine result.
function printRefusal(name: string, result: CallResult, output: CliOutput): void {
  if (result.kind !== 'response' || result.outcome !== 'invalid') return
  const { reason } = result.body as Readonly<{ reason?: string }>
  if (reason === undefined) return
  output.stderr(
    `omne ${name}: ${reason === 'unknown-option' ? NO_SUCH_OPTION : `refused: ${reason}`}\n`,
  )
}

// The human channel also gets every release card, form card and inquiry card with a detail the answer holds; the machine result stays as it was.
function printCards(command: HitlCommand, result: CallResult, output: CliOutput): void {
  if (command.cards === undefined || result.kind !== 'response' || result.outcome !== 'succeeded')
    return
  for (const question of command.cards(result.body).map(questionOf)) {
    if (isRelease(question)) output.stderr(releaseLines(question))
    if (isDetailed(question)) output.stderr(inquiryLines(question))
    if (isForm(question)) output.stderr(formLines(question))
  }
}

function cardOf(values: Option, tenant: TenantId) {
  return {
    request: { tenantRef: encodeTenantText(tenant), requestId: values.get('--request') ?? '' },
    cardId: values.get('--card') ?? '',
  }
}

const listCards: HitlCommand = {
  name: 'list-cards',
  accepted: ['--session', '--state', '--limit', '--cursor', '--tenant', serverOption],
  required: [],
  build: (values, { messageId, tenant }) => {
    const wanted = values.get('--state') ?? 'pending'
    const limitText = values.get('--limit') ?? String(DEFAULT_LIMIT)
    const limit = Number(limitText)
    if (!DECIMAL.test(limitText)) return undefined
    const session = values.get('--session')
    return {
      send: link =>
        link.call(
          humanInterventionProtocol,
          'list-cards',
          {
            tenant,
            filter: {
              states: [wanted as CardState],
              ...(session === undefined ? {} : { sessionRef: session }),
            },
            cursor: values.get('--cursor') ?? null,
            limit,
          },
          messageId,
        ),
      echo: { messageId, tenant: encodeTenantText(tenant) },
    }
  },
  cards: body => (body as Readonly<{ items: readonly unknown[] }>).items,
}

const readCard: HitlCommand = {
  name: 'read-card',
  accepted: ['--request', '--card', '--tenant', serverOption],
  required: ['--request', '--card'],
  build: (values, { messageId, tenant }) => ({
    send: link =>
      link.call(
        humanInterventionProtocol,
        'read-card',
        { tenant, card: cardOf(values, tenant) },
        messageId,
      ),
    echo: { messageId, tenant: encodeTenantText(tenant) },
  }),
  cards: body => [(body as Readonly<{ item: unknown }>).item],
}

function replyOf(values: Option): Reply | undefined {
  const option = values.get('--option')
  const text = values.get('--text')
  const declined = values.has('--decline')
  if ([option !== undefined, text !== undefined, declined].filter(Boolean).length !== 1)
    return undefined
  if (option !== undefined) return { kind: 'selection', optionId: option }
  if (text !== undefined) return { kind: 'text', text }
  return { kind: 'decline' }
}

const submitReply: HitlCommand = {
  name: 'submit-reply',
  accepted: [
    '--request',
    '--card',
    '--revision',
    '--option',
    '--text',
    '--reply-id',
    '--tenant',
    serverOption,
  ],
  required: ['--request', '--card', '--revision'],
  switches: ['--decline'],
  build: (values, { messageId, tenant, newId }) => {
    const reply = replyOf(values)
    const revision = values.get('--revision') ?? ''
    if (reply === undefined) return undefined
    const replyId = values.get('--reply-id') ?? newId()
    return {
      send: link =>
        link.call(
          humanInterventionProtocol,
          'submit-reply',
          { tenant, card: cardOf(values, tenant), expectedRevision: revision, reply, replyId },
          messageId,
        ),
      echo: { messageId, replyId, tenant: encodeTenantText(tenant) },
    }
  },
}

const SUBMIT_FORM = 'submit-form'
const formRefusal = (reason: string) => `omne ${SUBMIT_FORM}: ${reason}\n`

function valueOf(field: FormField, text: string): FormEntry['value'] | string {
  switch (field.kind) {
    case 'text':
      return { kind: 'text', text }
    case 'number':
      return { kind: 'number', decimal: text }
    case 'choice':
      return { kind: 'choice', id: text }
    case 'choices':
      return { kind: 'choices', ids: text === '' ? [] : text.split(',') }
    case 'boolean':
      return text === 'true' || text === 'false'
        ? { kind: 'boolean', value: text === 'true' }
        : `the field "${field.name}" takes true or false`
  }
}

type FormPlan = Readonly<{ plain: ReadonlyMap<string, string>; secret: readonly string[] }>

/** What the options say of the fields of this card, or why they do not fit it. */
function formPlan(
  question: FormQuestion,
  lists: ReadonlyMap<string, readonly string[]>,
): FormPlan | string {
  const fields = new Map(question.fields.map(field => [field.name, field]))
  const plain = new Map<string, string>()
  const secret = lists.get('--secret') ?? []
  const given = new Set<string>()
  const take = (name: string): string | undefined => {
    if (!fields.has(name)) return `the card has no field "${name}"`
    if (given.has(name)) return `the field "${name}" is given twice`
    given.add(name)
    return undefined
  }
  for (const entry of lists.get('--field') ?? []) {
    const cut = entry.indexOf('=')
    if (cut < 1) return '--field takes <name>=<value>'
    const name = entry.slice(0, cut)
    const refused = take(name)
    if (refused !== undefined) return refused
    if (fields.get(name)?.secret === true)
      return `the field "${name}" is secret: name it with --secret and type its value at the prompt`
    plain.set(name, entry.slice(cut + 1))
  }
  const refused = secret.map(take).find(reason => reason !== undefined)
  return refused ?? { plain, secret }
}

async function formEntries(
  question: FormQuestion,
  plan: FormPlan,
  output: CliOutput,
  environment: CommandEnvironment,
): Promise<readonly FormEntry[] | ExitCode> {
  const texts = new Map(plan.plain)
  for (const name of plan.secret) {
    const read = await environment.services.readCredential(output.stderr)
    if (read.kind === 'failure') return localFailure(output, read.message)
    if (read.value === '') return usageError(output, 'omne: empty secret\n')
    texts.set(name, read.value)
  }
  const entries: FormEntry[] = []
  for (const field of question.fields) {
    const text = texts.get(field.name)
    if (text === undefined) continue
    const value = valueOf(field, text)
    if (typeof value === 'string') return usageError(output, formRefusal(value))
    entries.push({ name: field.name, value })
  }
  return entries
}

// A form is submitted in two calls: the card says the kind of each field and which ones are secret.
const submitForm: CommandSpec['run'] = async (args, output, environment) => {
  const read = readOptions(args, {
    accepted: [
      '--request',
      '--card',
      '--revision',
      '--field',
      '--secret',
      '--reply-id',
      '--tenant',
      serverOption,
    ],
    required: ['--request', '--card', '--revision'],
    switches: ['--remember'],
    repeatable: ['--field', '--secret'],
  })
  if (read.kind === 'unrecognized') return usageError(output, unrecognized(SUBMIT_FORM))
  if (read.kind === 'missing') return usageError(output, missingOption(SUBMIT_FORM, read.option))
  const given = tenantOption(read.values)
  if (given === null) return usageError(output, unrecognized(SUBMIT_FORM))
  const loaded = loadLogin(read.values, output, environment)
  if (loaded.kind === 'exit') return loaded.code
  const tenant = given ?? loaded.tenant
  const { newId } = environment.services
  const card = cardOf(read.values, tenant)
  const echo = { messageId: newId(), tenant: encodeTenantText(tenant) }
  const found = await loaded.link.call(
    humanInterventionProtocol,
    'read-card',
    { tenant, card },
    echo.messageId,
  )
  if (found.kind === 'rejected')
    return usageError(output, refusedRequest(SUBMIT_FORM, found.rejection))
  if (found.kind !== 'response' || found.outcome !== 'succeeded')
    return report(SUBMIT_FORM, found, echo, output)
  const question = questionOf((found.body as Readonly<{ item: unknown }>).item)
  if (!isForm(question)) return usageError(output, formRefusal('the card is not a form'))
  const plan = formPlan(question, read.lists)
  if (typeof plan === 'string') return usageError(output, formRefusal(plan))
  const fields = await formEntries(question, plan, output, environment)
  if (typeof fields === 'number') return fields
  const secret = new Set(plan.secret)
  const replyId = read.values.get('--reply-id') ?? newId()
  const messageId = newId()
  const result = await loaded.link.call(
    humanInterventionProtocol,
    SUBMIT_FORM,
    {
      tenant,
      card,
      expectedRevision: read.values.get('--revision') ?? '',
      replyId,
      fields,
      secretFields: question.fields
        .filter(field => field.secret || secret.has(field.name))
        .map(field => field.name),
      remember: read.values.has('--remember'),
    },
    messageId,
  )
  if (result.kind === 'rejected')
    return usageError(output, refusedRequest(SUBMIT_FORM, result.rejection))
  return report(SUBMIT_FORM, result, { messageId, replyId, tenant: echo.tenant }, output)
}

const run =
  (command: HitlCommand): CommandSpec['run'] =>
  (args, output, environment) =>
    runHitl(command, args, output, environment)

export const hitlCommands: readonly CommandSpec[] = [
  {
    name: 'list-cards',
    usage: '',
    summary: 'List the cards that wait for a person.',
    run: run(listCards),
  },
  {
    name: 'read-card',
    usage: '--request <id> --card <id>',
    summary: 'Read one card.',
    run: run(readCard),
  },
  {
    name: 'submit-reply',
    usage: '--request <id> --card <id> --revision <name>',
    summary: 'Reply to a card with an option, a text or a decline.',
    run: run(submitReply),
  },
  {
    name: SUBMIT_FORM,
    usage:
      '--request <id> --card <id> --revision <name> [--field <name>=<value>]... [--secret <name>]...',
    summary: 'Fill in a form card. A secret value is typed at a prompt, not given as an argument.',
    run: submitForm,
  },
]
