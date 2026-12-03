// A test MCP server with a mail thread, as its own process: `send_reply { thread, text }`, `send_mail { to, subject, text }` and the event `reply.received`.
// usage: L_TREE=<tree> node --experimental-strip-types mcp-mail-peer.mjs <file to write {target, control, pid} to>
// control: GET /reply?thread=<t>&text=<words>   /lose?on=1|0   /end (the peer ends every open subscription)   /state   (state: what was sent)
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = process.env.L_TREE ?? process.cwd()
const { modernPeer } = await import(
  pathToFileURL(join(tree, 'apps/harness-server/tests/rows/mcp/peer.ts')).href
)
const peer = await modernPeer([], {
  mail: true,
  letters: true,
  events: [
    {
      name: 'reply.received',
      description: 'a reply came in a mail thread',
      delivery: ['poll', 'push'],
      inputSchema: { type: 'object', properties: { thread: { type: 'string' } } },
      payloadSchema: { type: 'object' },
    },
  ],
})
const control = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const say = value => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(value))
  }
  if (url.pathname === '/reply')
    return say({
      eventId: peer.log.emit('reply.received', {
        thread: url.searchParams.get('thread') ?? 't-42',
        text: url.searchParams.get('text') ?? '',
      }),
    })
  if (url.pathname === '/end') {
    peer.log.terminate(-32024)
    return say({ ended: true })
  }
  if (url.pathname === '/lose') {
    peer.mail.lose(url.searchParams.get('on') === '1')
    return say({ losing: url.searchParams.get('on') === '1' })
  }
  return say({ sent: peer.mail.sent(), open: peer.log.open() })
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
