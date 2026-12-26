import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createRequestContents,
  sessionPlacesOf,
  type RequestContentsOptions,
} from '../src/cordis/request-contents.ts'
import { sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const options = (s: SqlScene, over: Partial<RequestContentsOptions<string>> = {}) => ({
  storage: s.storage,
  combination: s.combination,
  tenantDomainLookup: { lookup: async () => ({ kind: 'ready' as const, domain: s.domain }) },
  sessionAccessCheck: { check: async () => ({ kind: 'allowed' as const, evidence: s.grant }) },
  ...over,
})
const digestOf = (text: string): string =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`
const TEXT = JSON.stringify({ definition: 'coding@1', said: 'x'.repeat(70_000) })

describe('the texts the request records of a tenant name by digest', () => {
  it('are kept under the digest of their content and read back, by the process that kept them and by another', async () => {
    const s = await sqlScene('request-contents-kept')
    const asked = { access: s.access, session: s.access.session }
    const first = createRequestContents(options(s))
    expect(await first.keep({ ...asked, text: TEXT })).toEqual({
      kind: 'value',
      value: digestOf(TEXT),
    })
    expect(await first.read({ ...asked, digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: TEXT,
    })
    const second = createRequestContents(options(s))
    expect(await second.read({ ...asked, digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: TEXT,
    })
  })

  it('keep a text once: a second keep, by this process or another, gives the same digest and leaves one row', async () => {
    const s = await sqlScene('request-contents-once')
    const asked = { access: s.access, session: s.access.session, text: TEXT }
    const first = createRequestContents(options(s))
    const second = createRequestContents(options(s))
    const answers = [await first.keep(asked), await first.keep(asked), await second.keep(asked)]
    expect(answers).toEqual(answers.map(() => ({ kind: 'value', value: digestOf(TEXT) })))
    const digests = s.controls?.select('SELECT digest FROM sl_blob').rows.map(row => row[0])
    expect(digests?.filter(each => each === digestOf(TEXT))).toEqual([digestOf(TEXT)])
  })

  it('are kept in parts where one commit does not hold them, and read back as they were', async () => {
    const s = await sqlScene('request-contents-parts')
    const asked = { access: s.access, session: s.access.session }
    const refused: string[] = []
    const storage = {
      ...s.storage,
      commit: (input: Parameters<typeof s.storage.commit>[0]) => {
        if (JSON.stringify(input.commands).length < 300_000) return s.storage.commit(input)
        refused.push(input.identity.operation)
        const { identity } = input
        const kind = 'rejected_before_accept' as const
        return Promise.resolve({ kind, identity, reason: 'command_limit' as const, diagnostic: '' })
      },
    } as typeof s.storage
    const text = JSON.stringify(
      Array.from({ length: 9_000 }, (_, at) => `the tool number ${at}, "said"`),
    )
    const contents = createRequestContents(options(s, { storage }))
    expect(await contents.keep({ ...asked, text })).toEqual({
      kind: 'value',
      value: digestOf(text),
    })
    expect(refused).toEqual([`request-content:${digestOf(text)}`])
    expect(
      await createRequestContents(options(s)).read({ ...asked, digest: digestOf(text) }),
    ).toEqual({ kind: 'value', value: text })
  })

  it('are held in memory up to a size, the last asked for: one let go is read from the store again', async () => {
    const s = await sqlScene('request-contents-bounded')
    const asked = { access: s.access, session: s.access.session }
    let reads = 0
    const storage = {
      ...s.storage,
      read: (input: Parameters<typeof s.storage.read>[0]) => {
        reads += 1
        return s.storage.read(input)
      },
    } as typeof s.storage
    const contents = createRequestContents(options(s, { storage, knownBytes: 100_000 }))
    const [one, two] = ['1', '2'].map(mark => mark.repeat(70_000)) as [string, string]
    const readsOf = async (text: string): Promise<number> => {
      const before = reads
      expect(await contents.read({ ...asked, digest: digestOf(text) })).toEqual({
        kind: 'value',
        value: text,
      })
      return reads - before
    }
    await contents.keep({ ...asked, text: one })
    expect(await readsOf(one)).toBe(0)
    await contents.keep({ ...asked, text: two })
    expect(await readsOf(two)).toBe(0)
    expect(await readsOf(one)).toBeGreaterThan(0)
    expect(await contents.keep({ ...asked, text: two })).toEqual({
      kind: 'value',
      value: digestOf(two),
    })
  })

  it('hold nothing under a digest nothing was kept under, or under a text that is no digest', async () => {
    const s = await sqlScene('request-contents-none')
    const asked = { access: s.access, session: s.access.session }
    const contents = createRequestContents(options(s))
    expect(await contents.read({ ...asked, digest: digestOf('never kept') })).toEqual({
      kind: 'value',
      value: null,
    })
    expect(await contents.read({ ...asked, digest: 'not a digest' })).toEqual({
      kind: 'value',
      value: null,
    })
  })

  it('are neither kept nor read where the session may not be read, where the check cannot answer, or once the provider stopped', async () => {
    const s = await sqlScene('request-contents-refused')
    const asked = { access: s.access, session: s.access.session }
    const digest = digestOf(TEXT)
    const denied = createRequestContents(
      options(s, { sessionAccessCheck: { check: async () => ({ kind: 'denied' }) } }),
    )
    expect(await denied.keep({ ...asked, text: TEXT })).toEqual({ kind: 'denied' })
    expect(await denied.read({ ...asked, digest })).toEqual({ kind: 'denied' })
    const down = createRequestContents(
      options(s, {
        sessionAccessCheck: {
          check: async () => ({ kind: 'unavailable', diagnostic: 'the check is down' }),
        },
      }),
    )
    expect(await down.keep({ ...asked, text: TEXT })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the check is down',
    })
    const stopped = createRequestContents(options(s, { stopped: () => true }))
    expect(await stopped.read({ ...asked, digest })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the agentJournal plugin has stopped',
    })
    // Nothing of the three reached the store.
    expect(await createRequestContents(options(s)).read({ ...asked, digest })).toEqual({
      kind: 'value',
      value: null,
    })
  })

  it('ask whether this principal may read the adopted request of this session, and look the domain up for its tenant', async () => {
    const s = await sqlScene('request-contents-asked')
    const checks: unknown[] = []
    const lookups: unknown[] = []
    const contents = createRequestContents(
      options(s, {
        sessionAccessCheck: {
          check: async input => {
            checks.push(input)
            return { kind: 'allowed', evidence: s.grant }
          },
        },
        tenantDomainLookup: {
          lookup: async input => {
            lookups.push(input)
            return { kind: 'ready', domain: s.domain }
          },
        },
      }),
    )
    const asked = { access: s.access, session: s.access.session }
    await contents.keep({ ...asked, text: TEXT })
    await contents.read({ ...asked, digest: digestOf('never kept') })
    const check = {
      access: s.access,
      operation: 'history.readAdoptedRequest',
      target: { kind: 'session', session: s.access.session },
    }
    expect(checks).toEqual([check, check])
    const tenant = s.domain.scope.tenant
    expect(lookups).toEqual([{ tenant }, { tenant }])
  })

  it('are neither kept nor read for a tenant its codec did not mint, or where the check or the lookup throws', async () => {
    const s = await sqlScene('request-contents-thrown')
    const asked = { access: s.access, session: s.access.session }
    const forged = { ...asked, access: { ...s.access, tenant: { organization: 'x' } as never } }
    expect(await createRequestContents(options(s)).keep({ ...forged, text: TEXT })).toEqual({
      kind: 'denied',
    })
    const thrown = createRequestContents(
      options(s, {
        sessionAccessCheck: {
          check: async () => {
            throw new Error('boom')
          },
        },
      }),
    )
    expect(await thrown.read({ ...asked, digest: digestOf(TEXT) })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the access or domain check threw: Error: boom',
    })
    const failing = createRequestContents(
      options(s, {
        tenantDomainLookup: {
          lookup: async () => ({ kind: 'unavailable', diagnostic: 'the directory is down' }),
        },
      }),
    )
    expect(await failing.keep({ ...asked, text: TEXT })).toEqual({
      kind: 'unavailable',
      diagnostic: 'the directory is down',
    })
  })

  it('say so where the tenant has no transaction domain', async () => {
    const s = await sqlScene('request-contents-domain')
    const contents = createRequestContents(
      options(s, { tenantDomainLookup: { lookup: async () => ({ kind: 'unregistered' }) } }),
    )
    expect(
      await contents.keep({ access: s.access, session: s.access.session, text: TEXT }),
    ).toEqual({ kind: 'unavailable', diagnostic: 'the tenant has no transaction domain' })
  })
})

// An assembly that keeps the facts of each session in a domain of its own: three stores here, one for each of a
// session, the session it was forked from, and the session that one was forked from.
describe('the texts of sessions that each keep a domain of their own', () => {
  type Places = NonNullable<RequestContentsOptions<string>['places']>
  const unavailable = (diagnostic: string) => ({ kind: 'unavailable' as const, diagnostic })

  async function apart(sources: Readonly<Record<string, string | null | 'unreadable'>>) {
    const names = ['child', 'source', 'root']
    const scenes = await Promise.all(names.map(name => sqlScene(`request-contents-${name}`)))
    const [first] = scenes
    if (first === undefined) throw new Error('no scene')
    const at = (session: string) => scenes[names.indexOf(session)]
    const domainOf = (session: string) => ({ ...first.domain, transactionDomain: `dom-${session}` })
    const sceneIn = (transactionDomain: string) => {
      const scene = at(transactionDomain.replace(/^dom-/u, ''))
      if (scene === undefined) throw new Error(`no store for ${transactionDomain}`)
      return scene
    }
    const asked: string[] = []
    const places: Places = {
      domainOf: async (_tenant, session) =>
        at(session) === undefined
          ? unavailable(`the session ${session} has no domain`)
          : { kind: 'ready', domain: domainOf(session) },
      sourceOf: async (_tenant, session, domain) => {
        asked.push(`${session}@${domain.transactionDomain}`)
        const source = sources[session] ?? null
        return source === 'unreadable' ? unavailable('the fork is not readable') : (source as never)
      },
    }
    const storage = {
      ...first.storage,
      commit: request => sceneIn(request.identity.transactionDomain).storage.commit(request),
      query: identity => sceneIn(identity.transactionDomain).storage.query(identity),
      read: (request, readOptions) =>
        sceneIn(request.domain.transactionDomain).storage.read(request, readOptions),
    } satisfies typeof first.storage
    const contents = () => createRequestContents(options(first, { storage, places }))
    const of = (session: string) => ({ access: first.access, session: session as never })
    const heldBy = (session: string) =>
      at(session)
        ?.controls?.select('SELECT digest FROM sl_blob')
        .rows.map(row => row[0])
        .filter(digest => digest === digestOf(TEXT))
    return { contents, of, heldBy, asked }
  }

  it('are kept where the session keeps its facts, and read back there by another process', async () => {
    const s = await apart({})
    expect(await s.contents().keep({ ...s.of('source'), text: TEXT })).toEqual({
      kind: 'value',
      value: digestOf(TEXT),
    })
    expect([s.heldBy('source'), s.heldBy('child'), s.heldBy('root')]).toEqual([
      [digestOf(TEXT)],
      [],
      [],
    ])
    expect(await s.contents().read({ ...s.of('source'), digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: TEXT,
    })
    // A session that is no fork holds nothing another session kept.
    expect(await s.contents().read({ ...s.of('child'), digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: null,
    })
    expect(s.asked).toEqual(['child@dom-child'])
  })

  it('are kept by each session that keeps them, though this process knows the text from another', async () => {
    const s = await apart({})
    const contents = s.contents()
    await contents.keep({ ...s.of('source'), text: TEXT })
    await contents.keep({ ...s.of('child'), text: TEXT })
    await contents.keep({ ...s.of('child'), text: TEXT })
    expect([s.heldBy('source'), s.heldBy('child')]).toEqual([[digestOf(TEXT)], [digestOf(TEXT)]])
  })

  it('are found by a fork in the session it was forked from, and kept by the fork from then on', async () => {
    const s = await apart({ child: 'source' })
    await s.contents().keep({ ...s.of('source'), text: TEXT })
    const forked = s.contents()
    expect(await forked.read({ ...s.of('child'), digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: TEXT,
    })
    expect(s.heldBy('child')).toEqual([digestOf(TEXT)])
    // Another process finds it in the fork's own store, and asks for no source.
    const before = s.asked.length
    expect(await s.contents().read({ ...s.of('child'), digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: TEXT,
    })
    expect(s.asked.slice(before)).toEqual([])
  })

  it('are found through a fork of a fork, the nearest source first', async () => {
    const s = await apart({ child: 'source', source: 'root' })
    await s.contents().keep({ ...s.of('root'), text: TEXT })
    expect(await s.contents().read({ ...s.of('child'), digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: TEXT,
    })
    expect(s.asked).toEqual(['child@dom-child', 'source@dom-source'])
    expect([s.heldBy('child'), s.heldBy('source')]).toEqual([[digestOf(TEXT)], []])
  })

  it('hold nothing where no session up to the first holds the text, and look no further than the forks go', async () => {
    const s = await apart({ child: 'source', source: 'root' })
    expect(await s.contents().read({ ...s.of('child'), digest: digestOf(TEXT) })).toEqual({
      kind: 'value',
      value: null,
    })
    expect(s.asked).toEqual(['child@dom-child', 'source@dom-source', 'root@dom-root'])
    const looped = await apart({ child: 'source', source: 'child' })
    expect(await looped.contents().read({ ...looped.of('child'), digest: digestOf(TEXT) })).toEqual(
      {
        kind: 'value',
        value: null,
      },
    )
    expect(looped.asked).toHaveLength(16)
  })

  it('are not told as absent where the fork, or the domain of a session, cannot be read', async () => {
    const unread = await apart({ child: 'unreadable' })
    expect(await unread.contents().read({ ...unread.of('child'), digest: digestOf(TEXT) })).toEqual(
      unavailable('the fork is not readable'),
    )
    const gone = await apart({ child: 'elsewhere' })
    expect(await gone.contents().read({ ...gone.of('child'), digest: digestOf(TEXT) })).toEqual(
      unavailable('the session elsewhere has no domain'),
    )
    expect(await gone.contents().keep({ ...gone.of('elsewhere'), text: TEXT })).toEqual(
      unavailable('the session elsewhere has no domain'),
    )
  })
})

describe('where an assembly places the texts of a session', () => {
  it('is nowhere of its own while it keeps one domain for a tenant', async () => {
    const s = await sqlScene('request-contents-one-domain')
    const { storage, tenantDomainLookup } = options(s)
    expect(sessionPlacesOf({ storage, tenantDomainLookup })).toBeUndefined()
  })

  it('is the domain the session keeps its facts in, and its source is the session its fork was taken from', async () => {
    const s = await sqlScene('request-contents-places')
    const { storage, tenantDomainLookup } = options(s)
    const own = { ...s.domain, transactionDomain: 'dom-own' }
    const asked: unknown[] = []
    const places = sessionPlacesOf({
      storage,
      tenantDomainLookup,
      sessionDomainLookup: {
        lookup: async input => {
          asked.push(input)
          return { kind: 'ready', domain: own }
        },
      },
    })
    if (places === undefined) throw new Error('no places')
    const { tenant } = s.domain.scope
    const session = s.access.session
    expect(await places.domainOf(tenant, session)).toEqual({ kind: 'ready', domain: own })
    expect(asked).toEqual([{ tenant, session }])
    // The session of the scene is no fork.
    expect(await places.sourceOf(tenant, session, s.domain)).toBeNull()
    const reads: unknown[] = []
    const point = { kind: 'point', source: 'ses_source', epoch: 'e', upper: '3', reply: 'r' }
    s.rewriteReads.current = (request, answer) => {
      reads.push([request.handler, request.protocol, request.domain, request.input])
      return answer.kind === 'read'
        ? { ...answer, output: { ...point, previous: null, call: null } }
        : answer
    }
    expect(await places.sourceOf(tenant, session, own)).toBe('ses_source')
    expect(reads).toEqual([['session.fork-call', '1', own, { tenant, session }]])
    s.rewriteReads.current = (_request, answer) =>
      answer.kind === 'read' ? { ...answer, output: { kind: 'point' } } : answer
    expect(await places.sourceOf(tenant, session, own)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the fork does not decode',
    })
    s.rewriteReads.current = request =>
      ({ kind: 'unavailable', requestKey: request.requestKey, reason: 'read_failed' }) as never
    expect(await places.sourceOf(tenant, session, own)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the fork is not readable: read_failed',
    })
  })
})
