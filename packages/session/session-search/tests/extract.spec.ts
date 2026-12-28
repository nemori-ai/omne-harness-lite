import { describe, expect, it } from 'vitest'
import {
  BLOCK_SEPARATOR,
  DEFAULT_SEARCH_KINDS,
  MODEL_MARKER,
  SEARCHABLE_KINDS,
  SEARCH_PARTS,
  documentOf,
  documentRow,
  foldText,
  kindMarker,
  partMarker,
} from '../src/index.ts'
import { ALPHABET, entryOf, random, randomText, tree } from './support.ts'

type Entry = ReturnType<typeof entryOf>
const documentIn = (entry: Entry) => documentOf(entry, () => 1)
const textsOf = (entry: Entry, visibility: 'only' | 'any'): readonly string[] =>
  (documentIn(entry)?.blocks ?? [])
    .filter(block => visibility === 'any' || block.toModel)
    .map(block => block.text)
const kindIn = (entry: Entry) => documentIn(entry)?.kind ?? null
const rowOf = (entry: Entry) => documentRow(documentIn(entry)!)

const indexed = (block: string): string =>
  ['\u0002', '\u0003', '\u0004'].reduce(
    (text, reserved) => text.replaceAll(reserved, '\u0001'),
    foldText(block),
  )

describe('the searchable text of a log entry', () => {
  it('reads the words of a named text, which carries an origin, like any text block', () => {
    const visibility = { toHuman: true, toModel: true }
    const origin = { name: 'skill:review', layer: 'tenant', version: '3', digest: 'd' }
    const message = {
      id: `msg_${'1'.padStart(22, '0')}`,
      role: 'user',
      blocks: [
        { kind: 'text', id: 'b0', visibility, text: '帮我用 /review 看一下' },
        { kind: 'text', id: 'b1', visibility, text: '先读改动再说哪里不对', origin },
      ],
    }
    const entry = { ...entryOf('message.user', []), payload: tree({ message }) }
    expect(textsOf(entry, 'any')).toEqual(['帮我用 /review 看一下', '先读改动再说哪里不对'])
  })

  it('puts every text of an entry in its one row, and marks what the row holds (SH-1, SH-7)', () => {
    const seed = 20261119
    const rng = random(seed)
    for (let round = 0; round < 400; round += 1) {
      const kind = rng.pick([...SEARCHABLE_KINDS, 'message.delivered', 'run.started'])
      const blocks = Array.from({ length: rng.below(5) }, () => ({
        text: randomText(rng, 12),
        toModel: rng.next() < 0.6,
        kind: rng.pick(['text', 'thinking', 'text']),
      }))
      const entry = entryOf(kind, blocks)
      const document = documentIn(entry)
      const where = `seed ${String(seed)} round ${String(round)}`
      const given = blocks.filter(block => block.text !== '')
      if (!kind.startsWith('message.') || kind === 'message.delivered' || given.length === 0) {
        expect(document, where).toBeNull()
        continue
      }
      expect(textsOf(entry, 'any'), where).toEqual(given.map(block => block.text))
      const row = rowOf(entry)
      const texts = given.map(block => indexed(block.text)).join(BLOCK_SEPARATOR)
      expect(row.startsWith(texts + BLOCK_SEPARATOR), where).toBe(true)
      expect(row.includes(MODEL_MARKER), where).toBe(given.some(block => block.toModel))
      expect(row.includes(partMarker('thinking')), where).toBe(
        given.some(block => block.kind === 'thinking'),
      )
      expect(row.includes(partMarker('words')), where).toBe(
        given.some(block => block.kind === 'text'),
      )
    }
  })

  it('makes no document of an entry that is not a searchable message', () => {
    const blocks = [{ text: 'hello' }]
    expect(documentIn(entryOf('message.delivered', blocks))).toBeNull()
    expect(textsOf(entryOf('message.delivered', blocks), 'any')).toEqual([])
    expect(kindIn(entryOf('message.delivered', blocks))).toBeNull()
    expect(documentIn(entryOf('run.started', blocks))).toBeNull()
    expect(documentIn(entryOf('message.user', []))).toBeNull()
    expect(kindIn(entryOf('message.user', blocks))).toBe('message.user')
  })

  it('reads nothing out of a payload that is not a message with blocks', () => {
    const entry = entryOf('message.user', [{ text: 'hello' }])
    const of = (plain: unknown) => ({ ...entry, payload: tree(plain) })
    for (const plain of [null, 'text', [], {}, { message: null }, { message: { blocks: 'x' } }])
      expect(documentIn(of(plain))).toBeNull()
    for (const plain of [
      [{ message: { blocks: [{ text: 'x' }] } }],
      { message: [{ blocks: [{ text: 'x' }] }] },
    ])
      expect(documentIn(of(plain))).toBeNull()
    const arrayBlock = of({
      message: { blocks: [[{ text: 'x' }], { text: 'kept', visibility: [true] }] },
    })
    expect(textsOf(arrayBlock, 'any')).toEqual(['kept'])
    expect(textsOf(arrayBlock, 'only')).toEqual([])
    const odd = of({
      message: { blocks: [null, 7, { text: 9 }, { text: '' }, { transcript: 'said' }] },
    })
    expect(textsOf(odd, 'any')).toEqual(['said'])
    expect(textsOf(odd, 'only')).toEqual([])
  })

  it('reads the payload as the JSON tree the log stores, not as plain data', () => {
    const entry = entryOf('message.user', [{ text: 'hello' }])
    const plain = { message: { blocks: [{ text: 'plain', visibility: { toModel: true } }] } }
    expect(documentIn({ ...entry, payload: plain } as never)).toBeNull()
    expect(textsOf({ ...entry, payload: tree(plain) }, 'only')).toEqual(['plain'])
    const stated = { message: { blocks: [{ text: 'x', visibility: { toModel: 'yes' } }] } }
    expect(textsOf({ ...entry, payload: tree(stated) }, 'only')).toEqual([])
    expect(textsOf({ ...entry, payload: tree(stated) }, 'any')).toEqual(['x'])
  })

  it('leaves out what tells the model values as they are now, and keeps every other reminder (SH-10)', () => {
    const entry = entryOf('message.system_reminder', [])
    const message = { blocks: [{ text: 'pnpm run build' }] }
    const from = (source: unknown) =>
      documentIn({ ...entry, payload: tree({ message, source }) } as never)
    expect(from({ owner: 'runtime-context', record: 'r' })).toBeNull()
    for (const source of [{ owner: 'background-tool-execution' }, {}, null])
      expect(from(source)?.blocks).toMatchObject([{ text: 'pnpm run build' }])
  })

  it('leaves out looking back at sessions, asked and answered: it repeats what stands elsewhere (SH-10)', () => {
    const call = (name: string, given: object) => ({ kind: 'tool_call', name, arguments: given })
    const params = { text: 'the threshold' }
    const asked = [
      call('Sessions', { command: 'search', params }),
      call('Tools', { command: 'execute', params: { name: 'Sessions', arguments: params } }),
    ]
    for (const one of asked) {
      expect(documentIn(entryOf('message.assistant', [one]))).toBeNull()
      const said = entryOf('message.assistant', [{ text: 'I look back.' }, one])
      expect(textsOf(said, 'any')).toEqual(['I look back.'])
    }
    const other = call('Shell', { params: { script: 'cat <<X\nSessions\nparams.name: Sessions' } })
    expect(textsOf(entryOf('message.assistant', [other]), 'any')).toHaveLength(1)
    const answer = 'done Sessions search hits=1 complete=true next=none\n[{"text":"the threshold"}]'
    expect(documentIn(entryOf('message.tool', [{ text: answer }]))).toBeNull()
    expect(documentIn(entryOf('message.user', [{ text: answer }]))).not.toBeNull()
    expect(documentIn(entryOf('message.tool', [{ text: `$ x\n${answer}` }]))).not.toBeNull()
  })

  it('tells what was said from what was thought and from what went into a tool call (SH-7)', () => {
    const script = 'echo "hi"\nls -la C:\\tmp'
    const entry = entryOf('message.assistant', [
      { text: 'Seen One' },
      { kind: 'thinking', text: 'hidden', toModel: false },
      {
        kind: 'tool_call',
        name: 'Shell',
        arguments: { command: 'execute', params: { script, tries: [2, true, null], none: {} } },
      },
    ])
    expect(documentOf(entry, () => 4)).toEqual({
      kind: 'message.assistant',
      segment: 4,
      blocks: [
        { part: 'words', text: 'Seen One', toModel: true },
        { part: 'thinking', text: 'hidden', toModel: false },
        {
          part: 'call',
          toModel: true,
          text: [
            'Shell',
            'command: execute',
            `params.script: ${script}`,
            'params.tries[0]: 2',
            'params.tries[1]: true',
            'params.tries[2]: null',
          ].join('\n'),
        },
      ],
    })
  })

  it('takes a call that could not be read as it came, and one with a bare value or none', () => {
    const call = (more: object) =>
      textsOf(
        {
          ...entryOf('message.assistant', []),
          payload: tree({ message: { blocks: [{ kind: 'tool_call', ...more }] } }),
        },
        'any',
      )
    expect(
      textsOf(
        {
          ...entryOf('message.assistant', []),
          payload: tree({
            message: {
              blocks: [{ kind: 'tool_call_unparsed', name: 'Files', raw: '{"path": "a' }],
            },
          }),
        },
        'any',
      ),
    ).toEqual(['Files\n{"path": "a'])
    expect(call({ name: 'Files', arguments: { kind: 'string', value: 'bare' } })).toEqual([
      'Files\nbare',
    ])
    expect(call({ name: 'Files' })).toEqual(['Files'])
    expect(call({ arguments: { kind: 'string', value: 'no tool' } })).toEqual([])
  })

  it('files a continuity handoff baton under compaction, so default search never hits it', () => {
    const baton = '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger text'
    for (const kind of ['message.system_reminder', 'message.user'] as const) {
      const entry = entryOf(kind, [{ text: baton }])
      expect(kindIn(entry), kind).toBe('message.compaction')
      expect(rowOf(entry)).toContain(kindMarker('message.compaction'))
      expect(rowOf(entry)).not.toContain(kindMarker(kind))
    }
    expect(DEFAULT_SEARCH_KINDS).not.toContain('message.compaction')
    const ordinary = entryOf('message.system_reminder', [{ text: 'a reminder, no baton here' }])
    expect(kindIn(ordinary)).toBe('message.system_reminder')
    const quoted = entryOf('message.user', [{ text: 'please explain [OMNE_CONTINUITY_BATON_V1]' }])
    expect(kindIn(quoted)).toBe('message.user')
  })

  it('keeps the text of a row free of what marks it, and gives each mark one trigram of its own', () => {
    const entry = entryOf('message.tool', [{ text: 'a\u0002kub\u0003c\u0004d' }])
    const kinds = SEARCHABLE_KINDS.map(kindMarker)
    const parts = SEARCH_PARTS.map(partMarker)
    const marks = [...kinds, ...parts, MODEL_MARKER]
    expect(new Set(marks).size).toBe(marks.length)
    for (const marker of marks) expect(Array.from(marker)).toHaveLength(3)
    const text = 'a\u0001kub\u0001c\u0001d'
    const own = [kindMarker('message.tool'), partMarker('words'), MODEL_MARKER]
    const row = `${text}\u0001${own.map(marker => `${marker}\u0003`).join('')}`
    expect(rowOf(entry)).toBe(row)
    expect(documentRow(documentIn(entry)!, ['\u0004ab'])).toBe(`${row}\u0004ab\u0003`)
  })

  it('has symbols in its test alphabet that the rules above have to cope with', () => {
    expect(ALPHABET).toContain('\u0002')
    expect(ALPHABET).toContain('😀')
  })
})
