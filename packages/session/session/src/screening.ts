import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  bringsOrigin,
  commandInput,
  type HeldMention,
  handedGraphProblem,
  type InputSourceDeclaration,
  keepsTheWords,
  judgeIntakeBlocks,
  type Mention,
  mentionProblem,
  originalContent,
  parseInputSourceName,
  screenInput,
  type IntakeProcessor,
  type PointedAt,
  type Resolution,
  type RoutedInput,
  type SenderView,
  type SessionAccess,
  type SessionCommand,
  type SessionFailure,
  settleMentions,
} from '@omne-harness/session-contract'
import type { SessionDependencies } from './dependencies.ts'
import { messageOf, OWNERS, unavailable } from './failures.ts'
import type { TenantId } from '@omne-harness/legal-identity'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type Message = Ordinary['message']
type Screened = Outcome<SessionCommand, SessionFailure>
type Words = Readonly<{ message: Message; mentions?: readonly HeldMention[] }>
type Sources<P> = Pick<SessionDependencies<P>, 'sources' | 'admission' | 'resolver' | 'mentions'>

const FIELD = { accept: 'value', interrupt: 'urgent', create: 'creation.initial' } as const

function taken({ mentions: _brought, ...input }: Ordinary, { message, mentions }: Words): Ordinary {
  return { ...input, message, ...(mentions !== undefined && { mentions }) }
}

function withWords(command: SessionCommand, words: Words): SessionCommand {
  if (command.kind === 'accept' && command.input.value.kind === 'ordinary')
    return { ...command, input: { ...command.input, value: taken(command.input.value, words) } }
  if (command.kind === 'interrupt')
    return { ...command, input: { ...command.input, urgent: taken(command.input.urgent, words) } }
  return command
}

function current<T>(
  owner: 'sources' | 'admission' | 'resolver',
  what: string,
  read: () => T | null,
) {
  try {
    const value = read()
    return value === null ? fail(unavailable(OWNERS[owner], `${what} is absent`)) : succeed(value)
  } catch (error) {
    return fail(unavailable(OWNERS[owner], `${what} cannot be read: ${messageOf(error)}`))
  }
}

function acceptsOf<P>(dependencies: Sources<P>, input: Ordinary, tenant: TenantId) {
  const sources = current('sources', 'the registry of input sources', () =>
    dependencies.sources.current(),
  )
  if ('failure' in sources) return sources
  const name = parseInputSourceName(input.source)
  const found = name === null ? null : sources.ok.lookup(name, tenant)
  if (found === null || found.kind === 'absent')
    return fail(unavailable(OWNERS.sources, `the input source ${input.source} is not registered`))
  return succeed(found.declaration.accepts)
}

/** The processors this input goes through: none where none are registered, or its source is unscreened. */
function processorsOf<P>(
  dependencies: Sources<P>,
  input: Ordinary,
  tenant: TenantId,
): Outcome<readonly IntakeProcessor<P>[], SessionFailure> {
  const processors = current('admission', 'the list of processors before intake', () =>
    dependencies.admission.current(tenant),
  )
  // With nothing to run the source need not be known here: the commit judges it.
  if ('ok' in processors && processors.ok.length === 0) return processors
  const accepts = acceptsOf(dependencies, input, tenant)
  if ('failure' in accepts) return accepts
  return skipsScreening(accepts.ok) ? succeed([]) : processors
}

const skipsScreening = (accepts: InputSourceDeclaration['accepts']): boolean =>
  accepts.subject !== 'member' && !accepts.screened

function isUnscreened<P>(
  dependencies: Sources<P>,
  { tenant }: SessionAccess<P>,
  input: Ordinary,
): boolean {
  const accepts = acceptsOf(dependencies, input, tenant)
  return 'ok' in accepts && skipsScreening(accepts.ok)
}

/** The input as the processors of its source left it; a block names the block it refused. */
async function processed<P>(
  dependencies: Sources<P>,
  access: SessionAccess<P>,
  operation: SessionCommand['input']['operation'],
  input: Ordinary,
  field: string,
  start: Message,
): Promise<Outcome<Message, SessionFailure>> {
  const processors = processorsOf(dependencies, input, access.tenant)
  if ('failure' in processors) return processors
  const original = originalContent(input.message)
  const screened = await screenInput({
    processors: processors.ok,
    start,
    original,
    source: input.source,
    request: { input: input.input, operation },
    access,
  })
  if (screened.kind === 'screened') return succeed(screened.effective)
  const { processor } = screened
  if (screened.kind === 'unavailable')
    return fail(unavailable(OWNERS.admission, `processor ${processor}: ${screened.diagnostic}`))
  const index = original.blocks.findIndex(block => block.id === screened.block)
  return fail({
    kind: 'invalid',
    field: index < 0 ? field : `${field}.blocks[${index}]`,
    reason: `${processor}: ${screened.reason}`,
  })
}

const MEMBER_ONLY = Object.freeze(succeed(null))

const mentionsOf = ({ input }: SessionCommand): readonly Mention[] =>
  (input as Readonly<{ mentions?: readonly Mention[] }>).mentions ?? []

export function withoutLooking(command: SessionCommand): SessionCommand | null {
  const mentions = mentionsOf(command)
  const byPerson = mentions.filter(({ by }) => by === 'person')
  return byPerson.length === mentions.length
    ? null
    : ({ ...command, input: { ...command.input, mentions: byPerson } } as SessionCommand)
}

function longestQuote(command: SessionCommand): number | null {
  const bytes = mentionsOf(command).map(({ by, quote }) =>
    by === 'person' ? Buffer.byteLength(quote?.text ?? '') : 0,
  )
  const most = Math.max(0, ...bytes)
  return most === 0 ? null : bytes.indexOf(most)
}

export function asBrought<T>(
  command: SessionCommand,
  answer: Outcome<T, SessionFailure>,
): Outcome<T, SessionFailure> {
  if (!('failure' in answer)) return answer
  const { failure } = answer
  if (failure.kind === 'limited' && failure.resource === 'input-bytes') {
    const mention = longestQuote(command)
    return mention === null ? answer : fail({ ...failure, mention })
  }
  if (failure.kind !== 'invalid' || failure.mention === undefined) return answer
  const byPerson = mentionsOf(command).flatMap(({ by }, at) => (by === 'person' ? [at] : []))
  const mention = byPerson[failure.mention.mention] ?? failure.mention.mention
  return fail({ ...failure, mention: { ...failure.mention, mention } })
}

async function answerOf(resolve: () => Promise<Resolution>): Promise<Resolution> {
  try {
    return await resolve()
  } catch (error) {
    return { kind: 'unavailable', diagnostic: `threw: ${messageOf(error)}` }
  }
}

type Resolver<P> = Exclude<
  ReturnType<NonNullable<Sources<P>['resolver']>['current']>,
  'none' | null
>

function outcomeOf(
  answer: Resolution,
  original: Message,
  field: string,
): Outcome<Words, SessionFailure> {
  switch (answer.kind) {
    case 'input':
      return keepsTheWords(original, answer.effective)
        ? succeed({
            message: answer.effective,
            ...(answer.mentions?.length && { mentions: answer.mentions }),
          })
        : fail(unavailable(OWNERS.resolver, 'the resolver changed the words it was given'))
    case 'refused':
      return fail({
        kind: 'invalid',
        field,
        reason: answer.reason,
        ...(answer.mention !== undefined && { mention: answer.mention }),
      })
    case 'operation': {
      const { name, args, asked } = answer
      return fail({ kind: 'unsupported', request: { name, args, asked } })
    }
    case 'unavailable':
      return fail(unavailable(OWNERS.resolver, answer.diagnostic))
  }
}

function resolverFor<P>(
  dependencies: Sources<P>,
  input: Ordinary,
  tenant: TenantId,
): Outcome<Resolver<P> | null, SessionFailure> {
  const declared = dependencies.resolver
  if (declared === undefined) return MEMBER_ONLY
  const resolver = current('resolver', 'the utterance resolver', () => declared.current(tenant))
  if ('ok' in resolver && resolver.ok === 'none') return MEMBER_ONLY
  const accepts = acceptsOf(dependencies, input, tenant)
  if ('failure' in accepts) return accepts
  if (accepts.ok.subject !== 'member') return MEMBER_ONLY
  if ('failure' in resolver) return resolver
  return resolver.ok === 'none' ? MEMBER_ONLY : succeed(resolver.ok)
}

function pointedAt<P>(
  { mentions: checks }: Sources<P>,
  access: SessionAccess<P>,
  mentions: readonly Mention[],
): PointedAt {
  return {
    byPerson: mentions.some(({ by }) => by === 'person'),
    spans: mentions.flatMap(({ at }) => (at === null ? [] : [at])),
    settle: () =>
      settleMentions(
        mentions,
        signal =>
          checks?.current()?.open(access, signal) ??
          (async () => ({ kind: 'unavailable', diagnostic: 'nothing checks mentions here now' })),
      ),
  }
}

function unresolved(
  message: Message,
  mentions: readonly Mention[],
  field: string,
): Outcome<Words, SessionFailure> {
  const mention = mentions.findIndex(({ by }) => by === 'person')
  if (mention < 0) return succeed({ message })
  return fail({
    kind: 'invalid',
    field,
    reason: 'what the words point at cannot be read here',
    mention: { mention, why: 'no-source' },
  })
}

/** A member's words as the resolver read them; a refusal is not queued and an operation is not a message. */
async function resolved<P>(
  dependencies: Sources<P>,
  access: SessionAccess<P>,
  command: SessionCommand,
  input: Ordinary,
  field: string,
): Promise<Outcome<Words, SessionFailure>> {
  const original = originalContent(input.message)
  const found = resolverFor(dependencies, input, access.tenant)
  if ('failure' in found) return found
  const { seen } = command.input as Readonly<{ seen?: SenderView }>
  const mentions = mentionsOf(command)
  const resolver = found.ok
  if (resolver === null) return unresolved(original, mentions, field)
  const answer = await answerOf(() =>
    resolver.resolve({
      original,
      seen: seen ?? null,
      ...(mentions.length > 0 && { pointed: pointedAt(dependencies, access, mentions) }),
      source: input.source,
      request: { input: input.input, operation: command.input.operation },
      access,
    }),
  )
  return outcomeOf(answer, original, field)
}

/** The command to commit: its input as the resolver and the processors before intake left it (SE-37, SE-38). */
export async function screenCommand<P>(
  dependencies: Sources<P>,
  access: SessionAccess<P>,
  command: SessionCommand,
): Promise<Screened> {
  if (command.kind === 'create') {
    const { creation, loopGraph } = command.input
    const wrong = handedGraphProblem(creation.initialLoop, loopGraph)
    if (wrong !== null) return fail({ kind: 'invalid', ...wrong })
  }
  const input = commandInput(command)
  if (input === null) return succeed(command)
  const field = `${FIELD[command.kind as keyof typeof FIELD]}.message`
  if (bringsOrigin(input.message))
    return fail({
      kind: 'invalid',
      field,
      reason: 'a text says where it came from only when intake says so',
    })
  const original = originalContent(input.message)
  const inline = judgeIntakeBlocks(original)
  if (inline?.kind === 'inline')
    return fail({
      kind: 'invalid',
      field: `${field}.blocks[${inline.index}]`,
      reason: 'a block of inline bytes is not accepted: upload the media and send its reference',
    })
  // The first input of a new session goes through no processor: it carries words only.
  const misplaced = mentionProblem(original, mentionsOf(command))
  if (misplaced !== null)
    return fail({
      kind: 'invalid',
      field: `mentions[${String(misplaced.mention)}]`,
      reason: misplaced.reason,
    })
  const words =
    command.kind === 'create'
      ? succeed({ message: original })
      : await resolved(dependencies, access, command, input, field)
  if ('failure' in words) return words
  const effective =
    command.kind === 'create'
      ? succeed(original)
      : await processed(
          dependencies,
          access,
          command.input.operation,
          input,
          field,
          words.ok.message,
        )
  if ('failure' in effective) return effective
  const unmeasured = judgeIntakeBlocks(effective.ok)
  if (unmeasured !== null && isUnscreened(dependencies, access, input))
    return fail({
      kind: 'invalid',
      field: `${field}.blocks[${unmeasured.index}]`,
      reason: `the source ${input.source} is declared unscreened: nothing measures what its blocks refer to, so it brings words only`,
    })
  if (unmeasured !== null)
    return fail(
      unavailable(
        OWNERS.admission,
        `no processor before intake measured the content block ${unmeasured.block} refers to`,
      ),
    )
  return succeed(withWords(command, { ...words.ok, message: effective.ok }))
}
