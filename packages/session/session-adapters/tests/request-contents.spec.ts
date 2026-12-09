import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createRequestContents,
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
