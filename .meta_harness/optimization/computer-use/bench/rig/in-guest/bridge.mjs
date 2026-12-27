// In the guest: a server of tools that speaks over its standard input and output, put on a port of this machine, where
// omne finds it.   node bridge.mjs <port> <command> [argument]...
// omne hands on the words of such a server and leaves out its pictures and most of what it says of itself. Both are kept
// in BENCH_KEPT, where to-meter.mjs puts them back into what the model is asked: nobody is compared blindfolded.
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { markOf } from './kept.mjs'

const [port, command, ...given] = process.argv.slice(2)
const peer = spawn(command, given, { stdio: ['pipe', 'pipe', 'inherit'] })
peer.once('exit', code => {
  console.error(`the server of the tools ended with ${String(code)}`)
  process.exit(1)
})
const kept = process.env.BENCH_KEPT
mkdirSync(kept, { recursive: true })
const words = { instructions: '', tools: [] }
/** The answer as omne gets it: a picture is a word that stands for it. */
function noted({ result, ...said }) {
  if (result === undefined) return said
  if (result.serverInfo !== undefined) words.instructions = result.instructions ?? ''
  if (Array.isArray(result.tools))
    words.tools = result.tools.map(({ name, description }) => ({ name, description }))
  writeFileSync(join(kept, 'words.json'), JSON.stringify(words))
  if (!Array.isArray(result.content)) return { ...said, result }
  const content = result.content.map(block => {
    if (block.type !== 'image') return block
    const id = createHash('sha256').update(block.data).digest('hex').slice(0, 24)
    writeFileSync(join(kept, id), `data:${block.mimeType};base64,${block.data}`)
    return { type: 'text', text: markOf(id) }
  })
  return { ...said, result: { ...result, content } }
}
const session = randomUUID()
const waiting = new Map()
createInterface({ input: peer.stdout }).on('line', line => {
  const said = JSON.parse(line)
  const answer = waiting.get(said.id)
  // What it says of itself, and what it asks, goes to nobody: omne offers it nothing to ask for.
  if (answer === undefined || said.method !== undefined) return
  waiting.delete(said.id)
  answer(said)
})
const body = async request => {
  const parts = []
  for await (const part of request) parts.push(part)
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}
createServer(async (request, response) => {
  if (request.method === 'DELETE') return response.writeHead(204).end()
  if (request.method !== 'POST') return response.writeHead(405).end()
  const asked = await body(request)
  const isQuestion = asked.id !== undefined && asked.method !== undefined
  const answer = isQuestion ? new Promise(done => waiting.set(asked.id, done)) : undefined
  peer.stdin.write(`${JSON.stringify(asked)}\n`)
  if (answer === undefined) return response.writeHead(202).end()
  const said = JSON.stringify(noted(await answer))
  const head = { 'content-type': 'application/json', 'mcp-session-id': session }
  response.writeHead(200, head).end(said)
}).listen(Number(port), '127.0.0.1', () => console.log('ready'))
