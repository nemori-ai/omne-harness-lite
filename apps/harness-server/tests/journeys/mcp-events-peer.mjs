// A test MCP server that offers events, as its own process, with a control port: a journey makes things happen at the peer.
// usage: L_TREE=<tree> node --experimental-strip-types mcp-events-peer.mjs <file to write {target, control, pid} to>
// control: GET /emit?name=<kind>&id=<n>   /terminate?code=<n>   /state
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = process.env.L_TREE ?? process.cwd()
const { modernPeer } = await import(
  pathToFileURL(join(tree, 'apps/harness-server/tests/rows/mcp/peer.ts')).href
)
const kind = (name, description, delivery) => ({
  name,
  description,
  delivery,
  inputSchema: {
    type: 'object',
    properties: name === 'incident.created' ? { service: { type: 'string' } } : {},
  },
  payloadSchema: { type: 'object' },
})
const peer = await modernPeer([{ name: 'echo', description: 'Says it back.', answer: 'echo' }], {
  events: [
    kind('incident.created', 'an incident was opened', ['poll', 'push']),
    kind('Deploy Finished', 'a deploy finished', ['poll']),
    kind('audit.exported', 'an export was made', ['webhook']),
  ],
})
const control = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const say = value => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(value))
  }
  if (url.pathname === '/emit')
    return say({
      eventId: peer.log.emit(url.searchParams.get('name') ?? 'incident.created', {
        id: Number(url.searchParams.get('id') ?? 0),
        ...(url.searchParams.get('service') === null
          ? {}
          : { service: url.searchParams.get('service') }),
      }),
    })
  if (url.pathname === '/terminate') {
    peer.log.terminate(Number(url.searchParams.get('code') ?? -32024))
    return say({ terminated: true })
  }
  return say({
    open: peer.log.open(),
    asked: Object.fromEntries(peer.asked),
    sent: peer.log.sent(),
  })
})
control.listen(0, '127.0.0.1', () => {
  const out = {
    target: peer.target,
    control: `http://127.0.0.1:${control.address().port}`,
    pid: process.pid,
  }
  if (process.argv[2] !== undefined) writeFileSync(process.argv[2], JSON.stringify(out))
  console.log(JSON.stringify(out))
})
process.on('SIGTERM', () => void peer.close().then(() => process.exit(0)))
