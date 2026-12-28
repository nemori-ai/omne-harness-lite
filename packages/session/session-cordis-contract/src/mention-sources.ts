import type { Context } from '@deepseek-ai/cordis'
import { list, type Contract } from '@omne-harness/dynamis'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  CheckMention,
  Mention,
  MentionCheck,
  MentionedFile,
  MentionChecks,
  MentionPlace,
  MentionsAsked,
  MentionSearch,
  SessionAccess,
  SessionId,
} from '@omne-harness/session-contract'
import {
  askAll,
  askedOf,
  foundOf,
  inTime,
  thingOf,
  type Asking,
  type FoundGiven,
  type MentionFinding,
  type ThingGiven,
} from './mention-finding.ts'
import { PointService, type ScopeOf } from './point-service.ts'

export const SESSION_MENTION_SOURCES_POINT = 'session.mention-sources'

export const MENTION_SAYS_MOST = 16_000

declare const mentionSourceNameValue: unique symbol
export type MentionSourceName = string & { readonly [mentionSourceNameValue]: true }
export function mentionSourceName(text: string): MentionSourceName {
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?$/u.test(text))
    throw new TypeError(`"${text}" is no name of a mention source: <domain> or <domain>.<name>`)
  return text as MentionSourceName
}

export type MentionRoot = Readonly<{
  workspace: string
  instance: string
  name: string
  directory: string
  /** Null for all of the instance. */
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
  missing: readonly Readonly<{ name: string; reason: string }>[]
  signal: AbortSignal
}>

export type FoundMention =
  /** `version` is null for what has none, and for what is too much to read for telling: then `isUnsure`. What is `noted` is for the `write` of the source alone. */
  | Readonly<{
      kind: 'here'
      version: string | null
      isChanged: boolean
      isUnsure?: boolean
      lines?: number
      noted?: string
      file?: MentionedFile
    }>
  | Readonly<{ kind: 'gone'; movedTo?: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type MentionAt = Readonly<{ path: string }> | Readonly<{ identity: string }>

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
  find?(given: MentionGiven<P>, asked: MentionFinding): Promise<FoundGiven>
  /** The thing as it is now, with its version. Null for what is not there and what may not be seen alike. */
  locate?(given: MentionGiven<P>, at: MentionAt): Promise<ThingGiven | null>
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
  '{ principal, tenant, session, roots: [{ workspace, instance, name, directory, within, isMain, isWritable }], missing: [{ name, reason }], signal }'
const MENTION =
  '{ source, identity, version, shown, by, at, isDrafted, lines?: { from, to }, place?, quote? }'

const FINDING =
  '{ opening, words, within: identity | null, after: string | null, recent: [{ identity, why }], used: [{ workspace, instance }] }'
const THING =
  '{ identity, name, shown?, version?, kind?, icon?, directory?, workspace?, match?: "name-start" | "name" | "path", why?, opens?, isIgnored?, isLink?, atMs? }'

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
  revision: 2,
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
            'looks whether the thing is there now for this session, and answers { kind: "here", version, isChanged, isUnsure?, lines?, noted? } | { kind: "gone", movedTo? } | { kind: "unavailable", diagnostic }; gone, never there and not allowed are all "gone"',
            [{ name: 'mention', says: MENTION }],
          ),
        ),
        write: Object.freeze(
          asks(
            `the one line the model reads: where the thing is, and no content of it; at most ${String(MENTION_SAYS_MOST)} characters, a longer one counts as not to be checked. Only its first two parts, up to the second "，", are kept after a compaction: put there what the thing is known by. Put a name somebody chose in quotes, as JSON.stringify does`,
            [
              { name: 'mention', says: MENTION },
              { name: 'found', says: 'what `check` answered' },
            ],
          ),
        ),
        find: Object.freeze({
          ...asks(
            `finds things of this kind by what was typed after "@", and answers { things: [${THING}], missing?, end?: { kind: "all" } | { kind: "more", after, stopped: "page" | "time" } }; what is not all says so. With nothing typed it gives those of recent that are there, each with its why`,
            [{ name: 'asked', says: FINDING }],
          ),
          optional: true,
        }),
        locate: Object.freeze({
          ...asks('the thing it is now, with its version, or null', [
            { name: 'at', says: '{ path }, an absolute path on this computer, or { identity }' },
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

type Known = Readonly<{ source: MentionSource; isOfDeployment: boolean }>

async function asked(
  given: MentionGiven,
  { source, isOfDeployment }: Known,
  mention: Mention,
): Promise<MentionCheck> {
  const found = await source.check(given, mention)
  switch (found.kind) {
    case 'here': {
      const says = String(await source.write(given, mention, found)).replace(LINE_BREAKS, ' ')
      return says.length > MENTION_SAYS_MOST
        ? { kind: 'unavailable', diagnostic: `${mention.source} wrote more than a line may hold` }
        : {
            kind: 'here',
            version: found.version,
            says,
            ...(isOfDeployment && found.file !== undefined && { file: found.file }),
          }
    }
    case 'gone':
    case 'unavailable':
      return found
    default:
      return { kind: 'unavailable', diagnostic: `${mention.source} gave no answer` }
  }
}

type Held = Readonly<{ name: string; source: MentionSource | null }>
type Acting = Readonly<{ given: MentionGiven; held: readonly Held[] }>
const UNNAMED_ICON = 'question'
const NOT_NOW = Object.freeze({ kind: 'unavailable' as const })

export class SessionMentionSourcesService
  extends PointService
  implements MentionChecks<unknown>, MentionSearch<unknown>
{
  static readonly provide = 'sessionMentionSources'
  private host: MentionHost | null = null
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, SessionMentionSourcesService.provide, mentionSourcesContract, scopeOf)
  }

  workFor(host: MentionHost): void {
    const holds = (next: MentionHost | null): void => {
      if (next !== null || this.host === host) this.host = next
    }
    this.ctx.effect(() => {
      holds(host)
      return () => holds(null)
    }, 'session.mention-sources.host')
  }

  register(name: MentionSourceName, source: MentionSource): void {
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
        : asked(now, read, mention).catch((error: unknown) => ({
            kind: 'unavailable',
            diagnostic: error instanceof Error ? error.message : 'threw',
          }))
    }
  }

  async find(
    access: SessionAccess<unknown>,
    asked: MentionsAsked,
    signal: AbortSignal,
  ): ReturnType<MentionSearch<unknown>['find']> {
    const acting = await this.acting(access, signal)
    if (acting === null) return NOT_NOW
    const { given, held } = acting
    const only =
      asked.within === null ? asked.from?.map(each => each.source) : [asked.within.source]
    const asking = held.flatMap(({ name, source }): Asking[] => {
      if (only?.includes(name) === false) return []
      if (source === null) return [{ source: name, title: name, icon: UNNAMED_ICON, ask: null }]
      const { title, icon, find } = source
      if (typeof find !== 'function') return []
      const ask = async (until: AbortSignal) =>
        foundOf(await source.find!({ ...given, signal: until }, askedOf(name, asked)), source)
      return [{ source: name, title, icon, ask }]
    })
    const sources = await askAll(asking, signal)
    const left = new Map(this.held(access.tenant)?.map(each => [each.name, each.source]))
    const isLeft = ({ source: name }: Asking | (typeof sources)[number]): boolean =>
      left.get(name) === held.find(each => each.name === name)?.source
    return { kind: 'found', sources: sources.filter(isLeft) }
  }

  async locate(
    access: SessionAccess<unknown>,
    at: MentionPlace,
    signal: AbortSignal,
  ): ReturnType<MentionSearch<unknown>['locate']> {
    const acting = await this.acting(access, signal)
    if (acting === null) return NOT_NOW
    let isUntold = false
    for (const { name, source } of acting.held) {
      if ('source' in at && at.source !== name) continue
      if (typeof source?.locate !== 'function') {
        isUntold ||= 'source' in at
        continue
      }
      const asked = 'source' in at ? { identity: at.identity } : at
      const thing = await inTime(
        async until =>
          thingOf(await source.locate!({ ...acting.given, signal: until }, asked), source),
        signal,
      )
      isUntold ||= thing === undefined
      if (thing != null) return { kind: 'located', found: { source: name, thing } }
    }
    return isUntold ? NOT_NOW : { kind: 'located', found: null }
  }

  private async acting(
    access: SessionAccess<unknown>,
    signal: AbortSignal,
  ): Promise<Acting | null> {
    const held = this.held(access.tenant)
    const given = await inTime(async until => this.host?.given(access, until), signal)
    return held === null || given === undefined || 'unavailable' in given ? null : { given, held }
  }

  /** Every source by its name, those of the deployment first; null for a name that two have. */
  private held(tenant: TenantId): readonly Held[] | null {
    const listing = list<unknown>(
      this.tree.registry(),
      SESSION_MENTION_SOURCES_POINT,
      null,
      this.scopeOf(tenant),
    )
    if (listing.kind !== 'read') return null
    const held = new Map<string, MentionSource | null>()
    const items = listing.items
      .map(({ entry }) => entry)
      .toSorted((one, other) => one.scope.length - other.scope.length)
    for (const { key, item } of items) if (isSource(item)) held.set(key, item)
    for (const [first] of listing.conflicts) if (first !== undefined) held.set(first.key, null)
    return [...held].map(([name, source]) => ({ name, source }))
  }

  private source(tenant: TenantId, name: string): Known | MentionCheck {
    const listing = list<unknown>(
      this.tree.registry(),
      SESSION_MENTION_SOURCES_POINT,
      name,
      this.scopeOf(tenant),
    )
    if (listing.kind !== 'read') return { kind: 'unavailable', diagnostic: listing.detail }
    if (listing.conflicts.length > 0)
      return { kind: 'unavailable', diagnostic: `two sources are named ${name}` }
    const entry = listing.items[0]?.entry
    return entry !== undefined && isSource(entry.item)
      ? { source: entry.item, isOfDeployment: entry.scope.length === 0 }
      : { kind: 'no-source' }
  }
}
export const sessionMentionSourcesKey = SessionMentionSourcesService.provide
