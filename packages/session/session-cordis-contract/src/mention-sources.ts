import type { Context } from '@deepseek-ai/cordis'
import { list, type Contract } from '@omne-harness/dynamis'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  CheckMention,
  Mention,
  MentionCheck,
  MentionChecks,
  SessionAccess,
  SessionId,
} from '@omne-harness/session-contract'
import { PointService, type ScopeOf } from './point-service.ts'

export const SESSION_MENTION_SOURCES_POINT = 'session.mention-sources'

/** The most characters a source writes of one thing: it is where the thing is, and no content of it. */
export const MENTION_SAYS_MOST = 16_000

export type MentionRoot = Readonly<{
  workspace: string
  instance: string
  name: string
  directory: string
  /** The part of the instance it stands for, from the root of the instance; null for all of it. */
  within: string | null
  isMain: boolean
  isWritable: boolean
}>

/** Whom a source works for: the work principal of the session, not the person who spoke. */
export type MentionGiven<P = unknown> = Readonly<{
  principal: P
  tenant: TenantId
  session: SessionId
  roots: readonly MentionRoot[]
  signal: AbortSignal
}>

export type FoundMention =
  /** `version` is null for what has none, and for what is too much to read for telling: then `isUnsure`. */
  | Readonly<{
      kind: 'here'
      version: string | null
      isChanged: boolean
      isUnsure?: boolean
      lines?: number
    }>
  /** Gone, never there and out of reach are one answer: which of them is not told. */
  | Readonly<{ kind: 'gone'; movedTo?: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type MentionSource<P = unknown> = Readonly<{
  title: string
  icon: string
  check(given: MentionGiven<P>, mention: Mention): Promise<FoundMention>
  /** What the model is told of one that was found: where it is, and no content of it. A name goes in quotes (`quotedName`). */
  write(
    given: MentionGiven<P>,
    mention: Mention,
    found: Extract<FoundMention, { kind: 'here' }>,
  ): string | Promise<string>
  /** Without it nothing of this kind is found by typing `@`. */
  find?(given: MentionGiven<P>, asked: unknown): Promise<unknown>
  locate?(given: MentionGiven<P>, path: string): Promise<unknown>
}>

export type MentionHost = Readonly<{
  given(
    access: SessionAccess<unknown>,
    signal: AbortSignal,
  ): Promise<MentionGiven | Readonly<{ unavailable: string }>>
}>

const json = Object.freeze({ kind: 'json' } as const)
const text = Object.freeze({ kind: 'text' } as const)
const GIVEN =
  '{ principal, tenant, session, roots: [{ workspace, instance, name, directory, within, isMain, isWritable }], signal }'
const MENTION =
  '{ source, identity, version, shown, by, at, isDrafted, lines?: { from, to }, place?, quote? }'

const asks = (says: string, more: readonly Readonly<{ name: string; says: string }>[] = []) => ({
  shape: Object.freeze({
    kind: 'function',
    takes: Object.freeze([
      Object.freeze({ name: 'given', shape: json, says: GIVEN }),
      ...more.map(({ name, says: what }) => Object.freeze({ name, shape: json, says: what })),
    ]),
    gives: json,
  } as const),
  says,
})

const EXAMPLE = [
  '{"point":"session.mention-sources","key":"notes","module":"mentions.js","export":"source"}',
  'mentions.js:',
  'export const source = () => ({',
  '  title: "便签", icon: "note",',
  '  check: async (given, mention) => mention.identity === "1" ? { kind: "here", version: null, isChanged: false } : { kind: "gone" },',
  '  write: async (given, mention) => `便签 ${mention.identity}。`,',
  '})',
].join('\n')

const mentionSourcesContract: Contract = Object.freeze({
  tree: 'server',
  keyFrom: null,
  resolve: 'conflict',
  binding: 'run',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  name: SESSION_MENTION_SOURCES_POINT,
  title: '点名来源',
  arity: 'keyed-one',
  key: 'the name of the source: a domain, or <domain>.<name>; one of a plugin begins with the name of the plugin',
  gives: `whom it works for: ${GIVEN}; when signal is aborted it stops looking; and the thing pointed at: ${MENTION}`,
  caller: Object.freeze({ argument: 0, field: 'principal' }),
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      title: 'string',
      icon: 'string',
      check: 'function',
      write: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one kind of thing a person can point an agent at',
      fields: Object.freeze({
        title: Object.freeze({ shape: text, says: 'what a person sees this kind called' }),
        icon: Object.freeze({ shape: text, says: 'the name of an icon of the interface' }),
        check: Object.freeze(
          asks(
            'looks whether the thing is there now for this session, and answers { kind: "here", version, isChanged, isUnsure?, lines? } | { kind: "gone", movedTo? } | { kind: "unavailable", diagnostic }; gone, never there and not allowed are all "gone"',
            [{ name: 'mention', says: MENTION }],
          ),
        ),
        write: Object.freeze(
          asks(
            `the one line the model reads: where the thing is, and no content of it; at most ${String(MENTION_SAYS_MOST)} characters, a longer one counts as not to be checked. Put a name somebody chose in quotes, as JSON.stringify does`,
            [
              { name: 'mention', says: MENTION },
              { name: 'found', says: 'what `check` answered' },
            ],
          ),
        ),
        find: Object.freeze({
          ...asks('finds things of this kind by what was typed after "@"', [
            { name: 'asked', says: '{ words, within?, after?, recent, used }' },
          ]),
          optional: true,
        }),
        locate: Object.freeze({
          ...asks('the thing a path on this computer is, or null', [
            { name: 'path', says: 'an absolute path' },
          ]),
          optional: true,
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then send a message that points at one of its things: after the words stands the line it wrote.',
  onError:
    'one a person pointed at counts as not there and the message is not taken; one the interface added is left out',
  summary:
    'The kinds of thing a person can point an agent at. Read in the scope of the tenant whose session takes the words; a source is no permission: each looks for itself whether the session may see the thing. A source of the deployment is locked.',
  example: EXAMPLE,
})

const isSource = (item: unknown): item is MentionSource => {
  const { title, check, write } = (item ?? {}) as Partial<MentionSource>
  return typeof title === 'string' && typeof check === 'function' && typeof write === 'function'
}

const LINE_BREAKS = /[\s\p{Cc}\p{Zl}\p{Zp}]*[\p{Cc}\p{Zl}\p{Zp}][\s\p{Cc}\p{Zl}\p{Zp}]*/gu

async function asked(
  given: MentionGiven,
  source: MentionSource,
  mention: Mention,
): Promise<MentionCheck> {
  const found = await source.check(given, mention)
  switch (found.kind) {
    case 'here': {
      const says = String(await source.write(given, mention, found)).replace(LINE_BREAKS, ' ')
      return says.length > MENTION_SAYS_MOST
        ? { kind: 'unavailable', diagnostic: `${mention.source} wrote more than a line may hold` }
        : { kind: 'here', version: found.version, says }
    }
    case 'gone':
    case 'unavailable':
      return found
    default:
      return { kind: 'unavailable', diagnostic: `${mention.source} gave no answer` }
  }
}

export class SessionMentionSourcesService extends PointService implements MentionChecks<unknown> {
  static readonly provide = 'sessionMentionSources'
  private host: MentionHost | null = null
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, SessionMentionSourcesService.provide, mentionSourcesContract, scopeOf)
  }

  /** Whoever can act for a session says how; until then nothing can be checked. */
  workFor(host: MentionHost): void {
    const holds = (next: MentionHost | null): void => {
      if (next !== null || this.host === host) this.host = next
    }
    this.ctx.effect(() => {
      holds(host)
      return () => holds(null)
    }, 'session.mention-sources.host')
  }

  register(name: string, source: MentionSource): void {
    if (!isSource(source)) throw new TypeError(`${name} is no mention source`)
    this.putItem(SESSION_MENTION_SOURCES_POINT, name, source)
  }

  open(access: SessionAccess<unknown>, signal: AbortSignal): CheckMention {
    let given: ReturnType<MentionHost['given']> | undefined
    return async mention => {
      const read = this.source(access.tenant, mention.source)
      if ('kind' in read) return read
      const { host } = this
      if (host === null)
        return { kind: 'unavailable', diagnostic: 'nothing acts for a session now' }
      given ??= host.given(access, signal)
      const now = await given
      return 'unavailable' in now
        ? { kind: 'unavailable', diagnostic: now.unavailable }
        : asked(now, read.source, mention).catch((error: unknown) => ({
            kind: 'unavailable',
            diagnostic: error instanceof Error ? error.message : 'threw',
          }))
    }
  }

  private source(
    tenant: TenantId,
    name: string,
  ): Readonly<{ source: MentionSource }> | MentionCheck {
    const listing = list<unknown>(
      this.tree.registry(),
      SESSION_MENTION_SOURCES_POINT,
      name,
      this.scopeOf(tenant),
    )
    if (listing.kind !== 'read') return { kind: 'unavailable', diagnostic: listing.detail }
    if (listing.conflicts.length > 0)
      return { kind: 'unavailable', diagnostic: `two sources are named ${name}` }
    const source = listing.items[0]?.entry.item
    return isSource(source) ? { source } : { kind: 'no-source' }
  }
}
export const sessionMentionSourcesKey = SessionMentionSourcesService.provide
