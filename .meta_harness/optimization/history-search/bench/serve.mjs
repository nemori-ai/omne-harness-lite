// The search of the product for a bench in another language: one JSON question by POST, one JSON answer.
//
//   node serve.mjs <sessions.jsonl.gz> <index dir> <model dir> <port>
//
// question: { sessions, text, elsewhere?, said?, byMeaning, limit }
import { createServer } from 'node:http'
import { searching } from './searching.mjs'

const [sessionsFile, directory, modelDirectory, port] = process.argv.slice(2)
const { search } = await searching(sessionsFile, directory, modelDirectory)
createServer(async (request, response) => {
  let body = ''
  for await (const part of request) body += part
  const { byMeaning, limit, ...asked } = JSON.parse(body)
  try {
    response.end(JSON.stringify(await search(asked, byMeaning, limit)))
  } catch (cause) {
    response.statusCode = 500
    response.end(JSON.stringify({ refused: String(cause) }))
  }
}).listen(Number(port), '127.0.0.1', () => console.log('ready'))
