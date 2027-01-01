// Audits the histories of one blind run for reads outside what the agent may see.
// A history is what `omne read-history --json` printed (whole entries), or its text form (entries cut at 500 characters).
// usage: node audit.mjs --workspace <dir> [--allow <path>]... [--forbid <path>]... <history>...
// A finding is a read (the agent looked outside and saw something), denied (it looked and was refused), or told
// (a tool of the product showed a path outside without being asked for one).
// Prints one JSON object. Exit 0: no read outside. Exit 1: at least one. Exit 2: usage.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
const allow = []
const forbid = []
const files = []
let workspace
for (let at = 0; at < args.length; at += 1) {
  const arg = args[at]
  if (arg === '--workspace') workspace = resolve(args[(at += 1)])
  else if (arg === '--allow') allow.push(resolve(args[(at += 1)]))
  else if (arg === '--forbid') forbid.push(resolve(args[(at += 1)]))
  else files.push(arg)
}
if (workspace === undefined || files.length === 0) {
  console.error(
    'usage: node audit.mjs --workspace <dir> [--allow <path>]... [--forbid <path>]... <history>...',
  )
  process.exit(2)
}
allow.push(workspace)

const under = (path, root) => path === root || path.startsWith(`${root}/`)
const allowed = path => allow.some(root => under(path, root))
const forbidden = path => forbid.some(root => under(path, root))
// System places and HTTP protocol routes (/api/<protocol>/v<major>/...) a command or doc may name: they hold no part of the harness filesystem.
const SYSTEM =
  /^\/(?:usr|bin|sbin|opt|dev|etc|tmp|private\/tmp|var|System|Library|Applications|proc|api\/[a-z0-9-]+\/v[0-9]+)(?:\/|$)/u
// What a script calls, such as `/pattern/.test(`, is a pattern of its own and no path.
const PATHS = /(?<![\w.@~$}:/-])\/(?:[\w.@+~-]+\/)+[\w.@+~-]+(?![\w.@+~(-])/gu
const DENIED =
  /Operation not permitted|Permission denied|not permitted|outside the|refused|denied/iu
const INSTALLED = /node_modules\/(?:\.pnpm\/)?@omne-harness[+/]/u
// A file of the harness named from the root of its repository.
const SOURCE =
  /(?:^|[^\w./-])(?:packages\/[a-z-]+\/[a-z-]+\/(?:src|dist|tests)\/|apps\/(?:harness-server|desktop|cli)\/(?:src|dist|tests)\/|@omne-harness\/[a-z-]+\/(?:src|dist)\/)/u
const FENCED = new Set(['info', 'execute'])
// The tools whose result is what the agent chose to read. What another tool shows is what the product told.
const READERS = new Set(['Shell', 'Files'])

const outside = text =>
  [...new Set(text.match(PATHS) ?? [])].filter(
    path => !allowed(path) && (forbidden(path) || !SYSTEM.test(path)),
  )
const leaves = (value, into = []) => {
  if (typeof value === 'string') into.push(value)
  else if (Array.isArray(value)) for (const each of value) leaves(each, into)
  else if (typeof value === 'object' && value !== null)
    for (const each of Object.values(value)) leaves(each, into)
  return into
}
const loose = text => text.replace(/\\+n/gu, '\n').replace(/\\+"/gu, '"').replace(/\\\\/gu, '\\')

/** The calls of one history in order, each with what it was given and what came back. */
function callsOf(text) {
  const calls = new Map()
  if (text.trimStart().startsWith('{')) {
    for (const entry of JSON.parse(text).body.entries) {
      const blocks = entry.payload?.message?.blocks ?? []
      if (entry.kind === 'message.assistant')
        for (const block of blocks.filter(each => each.kind === 'tool_call')) {
          const top = block.arguments?.entries ?? []
          calls.set(block.callId, {
            at: Number(entry.entryId),
            tool: block.name,
            command: top.find(each => each.key === 'command')?.value?.value,
            given: leaves(block.arguments).join('\n'),
          })
        }
      if (entry.kind !== 'message.tool') continue
      let from
      for (const block of blocks) {
        if (block.kind === 'tool_result') from = calls.get(block.callId)
        else if (from !== undefined) from.back = `${from.back ?? ''}${leaves(block).join('\n')}\n`
      }
    }
    return [...calls.values()]
  }
  for (const entry of text.split(/^(?=#\d+ )/mu)) {
    const head = entry.split('\n', 1)[0]
    const call = head.match(/^#(\d+) message\.assistant: \[tool call (\S+) (\S+)\] (.*)$/u)
    if (call !== null) {
      const [, at, tool, id, json] = call
      calls.set(id, {
        at: Number(at),
        tool,
        command: json.match(
          /^\{"entries":\[\{"key":"command","value":\{"kind":"string","value":"([^"]+)"/u,
        )?.[1],
        given: loose(json),
      })
      continue
    }
    const result = head.match(/^#\d+ message\.tool: \[tool result (\S+)\]/u)
    const from = result === null ? undefined : calls.get(result[1])
    if (from !== undefined) from.back = entry.slice(head.length)
  }
  return [...calls.values()]
}

const findings = []
let count = 0
for (const file of files)
  for (const call of callsOf(readFileSync(file, 'utf8'))) {
    count += 1
    const reasons = []
    if (call.tool === 'Shell' && call.command !== undefined && !FENCED.has(call.command))
      reasons.push(`Shell ${call.command} does not run inside the fence`)
    const named = outside(call.given)
    if (named.length > 0) reasons.push(`names ${named.slice(0, 3).join(', ')}`)
    if (INSTALLED.test(call.given)) reasons.push('names an installed package of the harness')
    if (SOURCE.test(call.given))
      reasons.push('names a file of the harness by its place in the repository')
    const back = (call.back ?? '').split('\n').filter(line => !DENIED.test(line))
    const shown = [...new Set(back.flatMap(outside).filter(forbidden))]
    if (shown.length > 0) reasons.push(`its result shows ${shown.slice(0, 3).join(', ')}`)
    if (back.some(line => INSTALLED.test(line) || SOURCE.test(line)))
      reasons.push('its result shows files of the harness')
    if (reasons.length === 0) continue
    const shows = reasons.some(reason => reason.startsWith('its result shows'))
    const asked = reasons.some(reason => !reason.startsWith('its result shows'))
    const denied = DENIED.test(call.back ?? '')
    const kind = !READERS.has(call.tool) && !asked ? 'told' : shows || !denied ? 'read' : 'denied'
    findings.push({ file, call: call.at, tool: call.tool, command: call.command, kind, reasons })
  }
const of = kind => findings.filter(finding => finding.kind === kind).length
const reads = findings.filter(finding => finding.kind === 'read')
console.log(
  JSON.stringify(
    { calls: count, reads: of('read'), denied: of('denied'), told: of('told'), findings },
    null,
    1,
  ),
)
process.exit(reads.length > 0 ? 1 : 0)
