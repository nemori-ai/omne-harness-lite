// A test MCP server with one action `lookup { text }`, as its own process; with a key it answers only requests that carry it.
// usage: L_TREE=<tree> node --experimental-strip-types mcp-plain-peer.mjs <file to write {target, control, pid} to> [key]
// control: GET /state   (state: the calls it was sent)
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = process.env.L_TREE ?? process.cwd()
const { testPeer } = await import(
  pathToFileURL(join(tree, 'apps/harness-server/tests/rows/mcp/peer.ts')).href
)
const key = process.argv[3]
const peer = await testPeer(
  [{ name: 'lookup', description: 'Looks a word up and answers what it found.', answer: 'echo' }],
  key === undefined ? {} : { bearer: key },
)
const control = createServer((_request, response) => {
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify({ calls: peer.calls }))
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
