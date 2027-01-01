import { readKey, type BlockReads } from './history-reads.ts'

export type RawEntry = Readonly<Record<string, unknown>>

const NO_READS: BlockReads = new Map()

const clipAt = 500

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined
}

function word(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function clip(text: string): string {
  return text.length > clipAt ? `${text.slice(0, clipAt)}...` : text
}

function commandCall(given: unknown): Readonly<{ command: string; params: unknown }> | undefined {
  const call = record(given)
  if (call === undefined || typeof call['command'] !== 'string') return undefined
  if (!/^[\w.-]{1,64}$/.test(call['command'])) return undefined
  if (Object.keys(call).some(key => key !== 'command' && key !== 'params')) return undefined
  if (call['params'] !== undefined && record(call['params']) === undefined) return undefined
  return { command: call['command'], params: call['params'] }
}

function renderToolCall(kind: string, fields: Readonly<Record<string, unknown>>): string {
  const given = fields['arguments'] ?? fields['partial'] ?? fields['raw']
  const named = kind === 'tool_call' ? commandCall(given) : undefined
  const tool =
    named === undefined ? word(fields['name']) : `${word(fields['name'])} ${named.command}`
  const call = `[tool call ${tool} ${word(fields['callId'])}]`
  const args = named === undefined ? given : named.params
  const shown = typeof args === 'string' ? args : (JSON.stringify(args) ?? '')
  return shown === '' ? call : `${call} ${clip(shown)}`
}

function sizeText(bytes: string): string {
  const count = Number(bytes)
  if (bytes === '' || !Number.isFinite(count)) return ''
  if (count < 1024) return ` ${String(count)} B`
  const [scaled, unit] = count < 1024 * 1024 ? [count / 1024, 'KB'] : [count / 1024 / 1024, 'MB']
  return ` ${scaled.toFixed(1)} ${unit}`
}

/** A block that is not words: its kind, its media type and its size, its words if it has any, and what the model read. */
function renderMedia(
  kind: string,
  fields: Readonly<Record<string, unknown>>,
  read?: string,
): string {
  const ref = record(fields['ref'])
  const type = word(ref?.['mediaType']) || word(fields['mediaType'])
  const shown = `[${kind}${type === '' ? '' : ` ${type}`}${sizeText(word(ref?.['bytes']))}]`
  const words = word(fields['transcript'])
  const said = words === '' ? shown : `${shown} ${clip(words)}`
  return read === undefined ? said : `${said} · model read: ${read}`
}

/** The blocks an app reads and draws: nothing to read as words. */
const DRAWN: Readonly<Record<string, string>> = {
  'omne.result-view': '[a view of the result]',
  'omne.call-children': '[the calls its program made]',
}

type Fields = Readonly<Record<string, unknown>>
type Render = (kind: string, fields: Fields, read?: string) => string
const BLOCKS: Readonly<Record<string, Render>> = {
  text: (_kind, fields) => DRAWN[word(fields['id'])] ?? word(fields['text']),
  tool_call: renderToolCall,
  tool_call_incomplete: renderToolCall,
  tool_call_unparsed: renderToolCall,
  tool_result: (_kind, fields) => `[tool result ${word(fields['callId'])}]`,
  image: renderMedia,
  voice: renderMedia,
  file: renderMedia,
}

function renderBlock(block: unknown, message: string, reads: BlockReads): string {
  const fields = record(block)
  if (fields === undefined) return clip(JSON.stringify(block) ?? '')
  const kind = word(fields['kind'])
  const render = Object.hasOwn(BLOCKS, kind) ? BLOCKS[kind] : undefined
  const read = reads.get(readKey(message, word(fields['id'])))
  return render?.(kind, fields, read) ?? `[${kind === '' ? 'unknown block' : kind}]`
}

function renderMessage(payload: Readonly<Record<string, unknown>>, reads: BlockReads): string {
  const message = record(payload['message'])
  const blocks = message?.['blocks']
  if (!Array.isArray(blocks)) return clip(JSON.stringify(payload))
  const id = word(message?.['id'])
  return blocks.map(block => renderBlock(block, id, reads)).join('\n')
}

function runEnded(fields: Fields): string {
  const terminal = record(fields['terminal'])
  const ended = `Run ${word(terminal?.['run'])} ended: ${word(terminal?.['outcome'])}`
  const cause = word(record(fields['cause'])?.['record'])
  return cause === '' || endedWell(word(terminal?.['outcome']), fields)
    ? ended
    : `${ended}\ncause: ${clip(cause)}`
}

/** A Run that handed off ended well too, unless a failure is what ended it. */
function endedWell(outcome: string, fields: Fields): boolean {
  const failure = record(record(fields['end'])?.['failure'])
  return outcome === 'completed' || (outcome === 'handed-off' && failure === undefined)
}

function sessionOpened(fields: Fields): string {
  const begins = `Session ${String(fields['ordinal'])} of this conversation begins`
  return record(fields['goesOn']) === undefined
    ? begins
    : `${begins}; the work of Run ${word(fields['after'])} goes on in it`
}

const ENTRIES: Readonly<Record<string, (fields: Fields) => string>> = {
  'run.started': fields => `Run ${word(fields['run'])} started (entry ${word(fields['entry'])})`,
  'run.terminal': runEnded,
  'session.opened': sessionOpened,
  'intake.routed': fields =>
    `Input ${word(fields['input'])} from ${word(record(fields['source'])?.['name'])}`,
}

function renderBody(kind: string, payload: unknown, reads: BlockReads): string {
  const fields = record(payload)
  if (fields !== undefined && kind.startsWith('message.')) return renderMessage(fields, reads)
  const render = Object.hasOwn(ENTRIES, kind) ? ENTRIES[kind] : undefined
  return fields === undefined || render === undefined
    ? clip(JSON.stringify(payload) ?? '')
    : render(fields)
}

export function renderEntry(entry: RawEntry, reads: BlockReads = NO_READS): string {
  const kind = word(entry['kind'])
  const body = renderBody(kind, entry['payload'], reads).split('\n').join('\n    ')
  return `#${word(entry['entryId'])} ${kind}: ${body}\n`
}

/** The entries as lines; where the session whose log holds them changes, one line says whose follow. */
export function renderEntries(entries: readonly RawEntry[], reads: BlockReads = NO_READS): string {
  const lines: string[] = []
  let last: unknown
  for (const entry of entries) {
    const source = entry['inheritedFrom']
    if (source !== last)
      lines.push(
        typeof source === 'string'
          ? `--- inherited: session ${source} ---\n`
          : '--- this session ---\n',
      )
    last = source
    lines.push(renderEntry(entry, reads))
  }
  return lines.join('')
}
