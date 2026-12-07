// The owner's calls of notification/v2 that have no screen yet in segment 3 (the page comes in segment 4): the same
// protocol a client speaks, with the saved login of the run.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { TREE } from './lib.mjs'

const load = member => import(pathToFileURL(join(TREE, member)).href)

/** A client of notification/v2 for the person of the run, and the tenant it speaks for. */
export async function ownerOf(d) {
  const { createClient, createHttpProtocolTransport } = await load(
    'packages/access/sdk/dist/core/index.js',
  )
  const { notificationProtocol } = await load(
    'packages/notification/notification-protocol/dist/index.js',
  )
  const { tenantCodec } = await load('packages/common/legal-identity/dist/index.js')
  const login = JSON.parse(readFileSync(join(d.dir, 'omne-home', 'login.json'), 'utf8'))
  const transport = createHttpProtocolTransport({
    origin: `http://127.0.0.1:${d.read('port').trim()}`,
    credentials: () => ({ proof: login.loginProof, tenant: login.tenantId }),
  })
  const parsed = tenantCodec.parse(login.tenantId)
  if (!parsed.ok) throw new Error('the saved tenant does not parse')
  const { readJsonText, writeJsonText } = await load('packages/common/json-text/dist/index.js')
  const limits = {
    maxBytes: 4_194_304,
    maxDepth: 64,
    maxItems: 100_000,
    maxMembers: 1_000,
    maxStringLength: 1_048_576,
    maxNumberLength: 100,
  }
  /** A plain value as the JSON tree the protocol carries, and back. */
  const tree = value => {
    const read = readJsonText(JSON.stringify(value), limits)
    if (read.kind !== 'ok') throw new Error('not JSON the protocol carries')
    return read.value
  }
  const plain = value => (value == null ? value : JSON.parse(writeJsonText(value)))
  return {
    client: createClient(notificationProtocol, transport),
    tenant: parsed.value,
    tree,
    plain,
  }
}
