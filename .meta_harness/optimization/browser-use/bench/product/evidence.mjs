// What a run leaves for a judge: what the agent said last, every call with what came back, its files and its pictures.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Keeps the beginning and the end, and says how much is gone from the middle. */
export function middleOut(text, most) {
  if (text.length <= most) return text
  const half = Math.floor(most / 2)
  return `${text.slice(0, half)}\n[… ${String(text.length - 2 * half)} characters left out …]\n${text.slice(-half)}`
}

const plain = value => {
  if (value === null || typeof value !== 'object') return value
  if (value.kind === 'object')
    return Object.fromEntries(value.entries.map(each => [each.key, plain(each.value)]))
  if (value.kind === 'array') return value.items.map(plain)
  if (value.kind === 'number') return Number(value.lexeme)
  return value.kind === 'null' ? null : 'value' in value ? value.value : value
}
const textsOf = (value, into = []) => {
  if (Array.isArray(value)) for (const each of value) textsOf(each, into)
  else if (value !== null && typeof value === 'object') {
    if (typeof value.text === 'string') into.push(value.text)
    for (const [key, each] of Object.entries(value)) if (key !== 'text') textsOf(each, into)
  }
  return into
}

/** The messages of a history, whatever envelope the entries carry them in. */
export function messagesOf(entries) {
  return entries.flatMap(entry => {
    const message =
      entry.message ?? entry.payload?.message ?? entry.body?.message ?? entry.entry?.message
    return message?.role === undefined ? [] : [message]
  })
}

export function traceOf(entries, most = 12_000) {
  const steps = []
  let said = ''
  for (const { role, blocks = [] } of messagesOf(entries)) {
    if (role === 'assistant') {
      const words = blocks
        .filter(({ kind }) => kind === 'text')
        .map(({ text }) => text)
        .join('\n')
        .trim()
      const calls = blocks.filter(({ kind }) => kind === 'tool_call')
      if (words !== '') said = words
      if (words !== '' && calls.length > 0)
        steps.push(`[step ${String(steps.length + 1)}] says: ${words}`)
      for (const call of calls)
        steps.push(
          `[step ${String(steps.length + 1)}] calls ${call.name} ${JSON.stringify(plain(call.arguments))}`,
        )
    } else if (role === 'tool')
      steps.push(
        `[step ${String(steps.length + 1)}] result: ${middleOut(textsOf(blocks).join('\n'), most)}`,
      )
  }
  return { said, trace: steps.join('\n') }
}

/** The texts that `Browser read` gave, in order, without what the tool says around them. */
export function partsIn(entries) {
  return messagesOf(entries).flatMap(({ role, blocks = [] }) => {
    const said = role === 'tool' ? textsOf(blocks).join('\n') : ''
    if (!/^done Browser read /u.test(said)) return []
    const [head] = said.split('\n', 1)
    const inside = /\[external data begins[^\]]*\]\n([\s\S]*)\n\[external data ends\]/u.exec(
      said,
    )?.[1]
    return inside === undefined ? [] : [{ content: inside, last: !/\bcursor=/u.test(head) }]
  })
}

/** The calls the model itself made, by tool and command. */
export function callsOf(entries) {
  const count = {}
  for (const { role, blocks = [] } of messagesOf(entries))
    if (role === 'assistant')
      for (const { kind, name, arguments: given } of blocks)
        if (kind === 'tool_call') {
          const command = plain(given)?.command
          const key = command === undefined ? name : `${name}.${String(command)}`
          count[key] = (count[key] ?? 0) + 1
        }
  return count
}

/** Every distinct picture that went to the model, in order. */
export function picturesIn(forwarded) {
  const found = new Map()
  for (const record of forwarded) collectPictures(record, found)
  return [...found.values()]
}

export function collectPictures({ part, body }, found) {
  if (part !== 'request' || typeof body !== 'string') return
  for (const [, type, data] of [
    ...body.matchAll(/data:(image\/\w+);base64,([A-Za-z0-9+/=]+)/gu),
    ...body.matchAll(/"media_type":"(image\/\w+)","data":"([A-Za-z0-9+/=]+)"/gu),
  ])
    found.set(createHash('sha256').update(data).digest('hex'), `data:${type};base64,${data}`)
}

export function filesIn(workspace) {
  const helper = join(import.meta.dirname, 'workspace_files.py')
  const done = spawnSync(
    'uv',
    [
      ...['run', '--no-project', '--with', 'pymupdf', '--with', 'pillow', '--with', 'openpyxl'],
      ...['--with', 'pypdf', 'python', '-I', helper, 'collect_findings', workspace],
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 120_000 },
  )
  if (done.status !== 0)
    throw new Error(`the files of the run were not read: ${done.stderr.slice(-300)}`)
  return JSON.parse(done.stdout).formatted_text ?? ''
}

export function evidenceOf(dir) {
  const file = join(dir, 'evidence.json')
  if (!existsSync(file)) throw new Error(`${dir} has no evidence`)
  return JSON.parse(readFileSync(file, 'utf8'))
}
