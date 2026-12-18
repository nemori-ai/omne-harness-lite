import { createHash } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import { createContextSourceRegistry } from '@omne-harness/request-context'
import {
  decodeGroupToken,
  type AssemblyOperations,
  type ContextSourceRegistry,
  type ContextSources,
  type ContextTarget,
  type ContributionResult,
  type ContributionsResult,
  type PromptContribution,
  type PromptContributionRegistry,
  type PromptContributionSet,
  type RegistrationRef,
  type RegistrationResult,
  type ScopeRef,
} from '@omne-harness/request-context-contract'
import {
  RequestContextService,
  requestContextTrustKey,
  type RequestContextIntercept,
} from '@omne-harness/request-context-cordis-contract/cordis'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
  type Placed,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  requestContextProviderConfig,
  selectPolicies,
  type RequestContextProviderOptions,
} from './config.ts'

export type { RequestContextProviderOptions } from './config.ts'

export const PROMPT_POINT = 'request-context.prompt'

const PROMPT_EXAMPLE =
  '{"point":"request-context.prompt","key":"notes-tone","data":{"kind":"variable","name":"notes-tone","value":"Keep each note short.","source":{"owner":"plugin","name":"notes","revision":"1","digest":"notes-tone-1"}}}'

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'
const SOURCE = ['owner', 'name', 'revision', 'digest'] as const

function isContribution(key: string, item: unknown): item is PromptContribution {
  if (!isRecord(item) || item['name'] !== key || 'scope' in item || 'revision' in item) return false
  const { source } = item
  if (!isRecord(source) || !SOURCE.every(field => isText(source[field]))) return false
  if (item['kind'] === 'variable') return isText(item['value'])
  const { uses } = item
  return (
    item['kind'] === 'section' &&
    isText(item['order']) &&
    isText(item['template']) &&
    (uses === undefined || (Array.isArray(uses) && uses.every(isText)))
  )
}

/** A tenant's section or variable counts when it is one under its own name; a section, when what it uses is a variable here. */
const shaped = (entry: Placed<PromptContribution>): boolean =>
  entry.scope.length === 0 || isContribution(entry.key, entry.item)

function withVariables(entries: readonly Placed<PromptContribution>[]) {
  const variables = new Set(
    entries.flatMap(({ item }) => (item.kind === 'variable' ? [item.name] : [])),
  )
  return entries.filter(({ scope, item }) => {
    if (scope.length === 0 || item.kind !== 'section') return true
    const uses = item.uses ?? []
    const named = [...item.template.matchAll(/\{\{([^{}]+)\}\}/gu)].map(match => match[1] ?? '')
    return uses.every(name => variables.has(name)) && named.every(name => uses.includes(name))
  })
}

const promptContract: Contract = Object.freeze({
  name: PROMPT_POINT,
  title: '系统提示词的段与变量',
  tree: 'server',
  arity: 'keyed-list',
  keyFrom: null,
  key: 'the name of the section or variable; the id is the scope it is local to, empty for every scope',
  gives: 'nothing: the item is data, a section with its template or a variable with its value',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ kind: 'string', name: 'string', source: 'object' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one piece of what a request says before the conversation',
      fields: Object.freeze({
        kind: Object.freeze({
          shape: Object.freeze({ kind: 'literal', values: Object.freeze(['variable', 'section']) }),
          says: 'whether this piece is a variable or a section',
        }),
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of this piece; it matches key, and two of one name in one place cancel each other',
        }),
        value: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          optional: true,
          says: 'when kind is "variable": the text value of the variable',
        }),
        order: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          optional: true,
          says: 'when kind is "section": the lexicographic sort key among sections',
        }),
        template: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          optional: true,
          says: 'when kind is "section": the section text, with {{var}} placeholders for each name in uses',
        }),
        uses: Object.freeze({
          shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'text' }) }),
          optional: true,
          says: 'when kind is "section": the variable names referenced in template',
        }),
        source: Object.freeze({
          shape: Object.freeze({
            kind: 'object',
            fields: Object.freeze({
              owner: Object.freeze({
                shape: Object.freeze({ kind: 'text' }),
                says: 'owner label, such as "plugin"',
              }),
              name: Object.freeze({
                shape: Object.freeze({ kind: 'text' }),
                says: 'plugin or source name',
              }),
              revision: Object.freeze({
                shape: Object.freeze({ kind: 'text' }),
                says: 'revision string, such as "1"',
              }),
              digest: Object.freeze({
                shape: Object.freeze({ kind: 'text' }),
                says: 'content digest string',
              }),
            }),
          }),
          says: 'who wrote it and which revision this text is',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then start a run: what it brings is in the prompt of the next request. For persistent cross-session facts or switches updated by the user, pair a read/write tool on tool.entry-sources (over ports.storage or ports.settings) with a short request-context.prompt section telling new conversations to call that read tool (note: runtime-context.tenant-blocks supplies coordinator/tools/extensions, not model messages directly).',
  resolve: 'conflict',
  binding: 'run',
  onError: 'a name put twice differently in one place is used neither time; the others are',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    "The sections and variables of the system prompt, always included in every request unconditionally (use a Skill or prompt command instead for task-specific formats or trigger phrases; a static prompt section cannot read dynamic settings on its own—pair with a tool or runtime-context block when toggled). Read for the scope a request is assembled in and the tenant that scope is in; the deployment's are locked, and a scope's own goes over the deployment's.",
  example: PROMPT_EXAMPLE,
})

export class RequestContextProvider extends RequestContextService<unknown> {
  static readonly inject = [requestContextTrustKey, dynamisKey]
  static readonly Config = requestContextProviderConfig
  readonly generation: string
  private static generations = 0
  private closed = false
  private readonly registry: ContextSourceRegistry<unknown>
  private readonly targets = new Map<RegistrationRef, ContextTarget>()
  private readonly revisions = new Map<string | null, number>()
  private readonly tree: DynamisService
  private readonly tenantOf: (scope: ScopeRef) => string | undefined
  readonly listenerErrors: unknown[] = []
  settled: Promise<unknown> = Promise.resolve()

  constructor(ctx: Context, options: RequestContextProviderOptions) {
    super(ctx)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(promptContract)])
    this.tenantOf = options.tenantOf ?? (() => undefined)
    this.generation = String(++RequestContextProvider.generations)
    const trust = ctx.requestContextTrust
    this.registry = createContextSourceRegistry<unknown>({
      principalBinding: trust.principalBinding,
      registrationAuthority: trust.registrationAuthority,
      policies: selectPolicies(options),
    })
    ctx.effect(() => () => {
      this.closed = true
      this.settled = this.registry.close()
    })
  }

  scopeConfig(): Partial<RequestContextIntercept> {
    return this[Service.resolveConfig]()
  }

  private changed(scope: ScopeRef | null) {
    const key = scope?.ref ?? null
    const revision = (this.revisions.get(key) ?? 0) + 1
    this.revisions.set(key, revision)
    try {
      this.ctx.emit(
        'request-context-cordis-contract/changed',
        scope,
        String(revision),
        this.generation,
      )
    } catch (error) {
      this.listenerErrors.push(error)
    }
  }
  private add(
    input:
      | Parameters<PromptContributionRegistry['contributeSection']>[0]
      | Parameters<PromptContributionRegistry['contributeVariable']>[0],
  ): ContributionResult {
    const config = this.scopeConfig()
    if (this.closed) return { kind: 'rejected', reason: 'closed', name: input.name }
    if (!Object.hasOwn(config, 'scope') || config.scope === undefined)
      return { kind: 'rejected', reason: 'no-scope', name: input.name }
    const scope = config.scope
    const key = scope?.ref ?? null
    const revision = String((this.revisions.get(key) ?? 0) + 1)
    const contribution = { ...input, scope, revision }
    const { tree } = this
    const entry = (by: Instance): Entry => ({
      point: PROMPT_POINT,
      key: input.name,
      id: key ?? '',
      scope: deployment,
      rank: 0,
      digest: `${input.name}@${by.fiber}#${by.generation}:${revision}`,
      item: contribution,
      lock: true,
    })
    let dispose: () => void
    try {
      dispose = this.ctx.effect(() => {
        const off = tree.put(by => [entry(by)])
        this.changed(scope)
        return () => {
          off()
          this.changed(scope)
        }
      })
    } catch {
      return { kind: 'rejected', reason: 'duplicate-name', name: input.name }
    }
    return { kind: 'registered', name: input.name, scope, revision, dispose }
  }
  contributeSection(
    ...[input]: Parameters<PromptContributionRegistry['contributeSection']>
  ): ContributionResult {
    const config = this.scopeConfig()
    if (config.scope === undefined)
      return { kind: 'rejected', reason: 'no-scope', name: input.name }
    const current = this.contributions(config.scope)
    if (current.kind === 'rejected') return { kind: 'rejected', reason: 'closed', name: input.name }
    for (const name of input.uses) {
      const variable = current.set.contributions.find(item => item.name === name)
      if (variable?.kind !== 'variable')
        return { kind: 'rejected', reason: 'unknown-variable', name: input.name }
    }
    return this.add(input)
  }
  contributeVariable(
    ...[input]: Parameters<PromptContributionRegistry['contributeVariable']>
  ): ContributionResult {
    return this.add(input)
  }
  /** The deployment's contributions and the scope's own, with the tenant's that the scope is in; a name put twice in one place is neither. */
  contributions(scope: ScopeRef | null): ContributionsResult {
    if (this.closed) return { kind: 'rejected', reason: 'closed' }
    const tenant = scope === null ? undefined : this.tenantOf(scope)
    const asker = tenant === undefined ? deployment : ['tenant', tenant]
    const read = list<PromptContribution>(this.tree.registry(), PROMPT_POINT, null, asker)
    if (read.kind !== 'read') return { kind: 'rejected', reason: 'closed' }
    const own = (id: string) => read.items.filter(({ entry }) => entry.id === id && shaped(entry))
    const placed = [...own(''), ...(scope === null ? [] : own(scope.ref))]
    const merged = new Map(placed.map(({ entry }) => [entry.key, entry]))
    const entries = withVariables([...merged.values()])
    return {
      kind: 'current',
      set: {
        contributions: entries.map(({ item, digest }) => ({
          ...item,
          ...(item.kind === 'section' && { uses: item.uses ?? [] }),
          scope: item.scope ?? null,
          revision: item.revision ?? hashOf(digest),
        })),
        generation: this.generation,
        digest: hashOf(JSON.stringify(entries.map(({ key, digest }) => [key, digest]))),
      },
    }
  }

  private live(sources: ContextSources<unknown>, scope: ScopeRef): ContextSources<unknown> {
    const prompt = sources.groups.prompt
    return {
      ...sources,
      groups: {
        ...sources.groups,
        prompt: {
          readCount: async call => {
            const count = await prompt.readCount(call)
            if (count.kind !== 'value') return count
            const set = this.contributions(scope)
            if (set.kind !== 'current')
              return { kind: 'unavailable', diagnostic: 'Registry is closed' }
            const token = decodeGroupToken(`${count.value}_${set.set.generation}_${set.set.digest}`)
            return 'failure' in token
              ? { kind: 'unavailable', diagnostic: 'Prompt token' }
              : { kind: 'value', value: token.ok }
          },
          readSource: async call => {
            const value = await prompt.readSource(call)
            if (value.kind !== 'value') return value
            const set = this.contributions(scope)
            if (set.kind !== 'current')
              return { kind: 'unavailable', diagnostic: 'Registry is closed' }
            const own = value.value.promptContributions
            const joined: PromptContributionSet =
              own === null
                ? set.set
                : {
                    contributions: [...own.contributions, ...set.set.contributions],
                    digest: JSON.stringify([own.digest, set.set.digest]),
                    generation: set.set.generation,
                  }
            return { kind: 'value', value: { ...value.value, promptContributions: joined } }
          },
        },
      },
    }
  }

  private bind(result: RegistrationResult, target: ContextTarget): RegistrationResult {
    if (result.kind !== 'registered') return result
    this.targets.set(result.handle.ref, target)
    const handle = result.handle
    const dispose = this.ctx.effect(() => () => {
      handle.withdraw()
    })
    return {
      kind: 'registered',
      handle: {
        ref: handle.ref,
        generation: handle.generation,
        withdraw() {
          dispose()
          return handle.withdraw()
        },
      },
    }
  }
  async register(
    ...[input]: Parameters<ContextSourceRegistry<unknown>['register']>
  ): Promise<RegistrationResult> {
    if (this.closed) return { kind: 'unavailable', diagnostic: 'Provider is closed' }
    const scope = input?.target?.scope
    const sources = scope === undefined ? input.sources : this.live(input.sources, scope)
    return this.bind(await this.registry.register({ ...input, sources }), input.target)
  }
  async replace(
    ...[input]: Parameters<ContextSourceRegistry<unknown>['replace']>
  ): Promise<RegistrationResult> {
    if (this.closed) return { kind: 'unavailable', diagnostic: 'Provider is closed' }
    const target = this.targets.get(input?.expected)
    const sources = target === undefined ? input.sources : this.live(input.sources, target.scope)
    const result = await this.registry.replace({ ...input, sources })
    return target === undefined ? result : this.bind(result, target)
  }
  assembly(target: ContextTarget): AssemblyOperations<unknown> {
    return this.registry.assembly(target)
  }
}
