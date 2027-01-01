// The protocols of the server of a run, as a client of the person reaches them.
const built = path => import(new URL(`../../../../packages/${path}/dist/index.js`, import.meta.url))

/** A client of a protocol of its package, by the login the run saved. */
export async function clientsOf(d) {
  const { createClient, createHttpProtocolTransport } = await import(
    new URL('../../../../packages/access/sdk/dist/core/index.js', import.meta.url)
  )
  const { tenantCodec } = await built('common/legal-identity')
  const login = JSON.parse(d.read('omne-home/login.json'))
  const transport = createHttpProtocolTransport({
    origin: d.origin(),
    credentials: () => ({ proof: login.loginProof, tenant: login.tenantId }),
  })
  const client = async (path, name) => createClient((await built(path))[name], transport)
  return { tenant: tenantCodec.parse(login.tenantId).value, client }
}

/** What the model calls of the last day cost, as the usage page would tell. */
export async function spent(d) {
  const { tenant, client } = await clientsOf(d)
  const { parseInstant } = await built('common/utc-instant')
  const now = Date.now()
  const at = ms => parseInstant(new Date(ms).toISOString()).value
  const usage = await client('usage/usage-protocol', 'usageProtocol')
  const asked = await usage['query-usage']({
    tenant,
    scope: { kind: 'tenant' },
    range: { from: at(now - 86_400_000), to: at(now + 60_000) },
    zone: 'UTC',
    bucket: 'none',
    groupBy: [],
  })
  const sumsIn = value => {
    if (typeof value !== 'object' || value === null) return undefined
    if (value.cost?.sums !== undefined) return value.cost.sums
    return Object.values(value)
      .map(sumsIn)
      .find(found => found !== undefined)
  }
  return sumsIn(asked) ?? asked.outcome
}

/** Every entry of a conversation, each with what it holds as plain data. */
export async function historyOf(d, session) {
  const { tenant, client } = await clientsOf(d)
  const sessions = await client('session/session-protocol', 'sessionProtocol')
  const { writeJsonText } = await built('common/json-text')
  const entries = []
  let body = { tenant, session, cursor: null, direction: 'forward', pageBytes: '262144' }
  for (;;) {
    const page = await sessions['read-history'](body)
    if (page.outcome !== 'succeeded') throw new Error(`the history: ${page.outcome}`)
    entries.push(
      ...page.body.entries.map(({ kind, payload }) => ({
        kind,
        payload: JSON.parse(writeJsonText(payload)),
      })),
    )
    if (page.body.exhausted || page.body.next === null) return entries
    body = { tenant, session, cursor: page.body.next }
  }
}
