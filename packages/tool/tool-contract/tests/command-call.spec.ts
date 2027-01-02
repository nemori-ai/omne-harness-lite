import { describe, expect, it } from 'vitest'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  commandCallSchema,
  commandMenu,
  decodeCommandCallText,
  describeCommandCallRejection,
  selectCommandText,
  type CommandCallEncoding,
  type ToolDefinition,
  INTENT_MAX_BYTES,
} from '@omne-harness/tool-contract'
import { readToolOperation, readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  COMMAND_CALL_ENCODINGS,
  commandArguments,
  commandGuide,
  commandExample,
  commandSignature,
  decodeCommandCall,
  describeCommandArgumentsRejection,
  defineCommandTool,
  defineToolOperation,
  encodeCommandCall,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  commandsDefinition,
  declaration,
  functionDefinition,
  ordinaryAuthor,
  ordinaryReturns,
  parameters,
} from './tool-values.ts'

const LIMITS = {
  maxBytes: 65536,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 1024,
  maxStringLength: 65536,
  maxNumberLength: 32,
}
function json(text: string): JsonValue {
  const read = readJsonText(text, LIMITS)
  if (read.kind !== 'ok') throw new Error(text)
  return read.value
}
type Commands = Extract<ToolDefinition, { kind: 'commands' }>
function withEncoding(encoding: CommandCallEncoding): Commands {
  const source = commandsDefinition()
  if (source.kind !== 'commands') throw new Error('commands')
  return { ...source, encoding }
}
const PARAMS = [
  '{}',
  '{"path":"a.txt"}',
  '{"path":"x","text":"line\\nnext","n":3,"deep":{"k":[1,true,null]}}',
]

describe('command call encodings', () => {
  for (const encoding of COMMAND_CALL_ENCODINGS) {
    const definition = withEncoding(encoding)
    const names = definition.commands.map(command => command.name)

    it(`${encoding}: decode inverts encode for every command and parameter object (RT)`, () => {
      for (const command of names)
        for (const text of PARAMS) {
          const params = json(text)
          if (params.kind !== 'object') throw new Error(text)
          for (const intent of [null, 'read the notes']) {
            const call = { command, intent, params }
            const encoded = encodeCommandCall(encoding, call)
            expect(decodeCommandCall(definition, encoded)).toEqual({ ok: call })
            expect(decodeCommandCallText(definition, writeJsonText(encoded))).toEqual({
              ok: call,
            })
          }
        }
    })

    it(`${encoding}: decode is undefined off the image of encode, with a named rejection`, () => {
      const reject = (text: string) => decodeCommandCallText(definition, text)
      expect(reject('[1]')).toEqual({ failure: { kind: 'not-object' } })
      expect(reject('{"params":{}}')).toEqual({ failure: { kind: 'command-missing' } })
      expect(reject('{"command":7}')).toEqual({ failure: { kind: 'command-missing' } })
      expect(reject('{"command":"nope"}')).toEqual({
        failure: { kind: 'command-unknown', command: 'nope' },
      })
      expect(reject('{"command":')).toMatchObject({ failure: { kind: 'unreadable' } })
      if (encoding === 'wrapped') {
        expect(reject(`{"command":"${names[0]}","path":"a"}`)).toEqual({
          ok: { command: names[0], intent: null, params: json('{"path":"a"}') },
        })
        expect(reject(`{"command":"${names[0]}","mode":"a"}`)).toEqual({
          failure: { kind: 'extra-field', field: 'mode' },
        })
        expect(reject(`{"command":"${names[1]}","path":"a"}`)).toEqual({
          failure: { kind: 'extra-field', field: 'path' },
        })
        expect(reject(`{"command":"${names[0]}","params":{"path":"a"},"path":"b"}`)).toEqual({
          failure: { kind: 'field-conflict', field: 'path' },
        })
        expect(reject(`{"command":"${names[0]}","params":[]}`)).toEqual({
          failure: { kind: 'params-not-object' },
        })
        expect(reject(`{"command":"${names[0]}"}`)).toEqual({
          ok: { command: names[0], intent: null, params: { kind: 'object', entries: [] } },
        })
      } else {
        expect(reject(`{"command":"${names[0]}","path":"a"}`)).toEqual({
          ok: { command: names[0], intent: null, params: json('{"path":"a"}') },
        })
      }
    })

    it(`${encoding}: a route selects any call that names a known command, and only those`, () => {
      const select = (text: string) => selectCommandText(names, text)
      expect(select(`{"command":"${names[0]}","params":[]}`)).toEqual({ ok: names[0] })
      expect(select(`{"command":"${names[0]}","x":1}`)).toEqual({ ok: names[0] })
      expect(select('{"command":"nope"}')).toEqual({
        failure: { kind: 'command-unknown', command: 'nope' },
      })
      expect(select('{"params":{}}')).toEqual({ failure: { kind: 'command-missing' } })
      expect(select('"read"')).toEqual({ failure: { kind: 'not-object' } })
      expect(select('{')).toMatchObject({ failure: { kind: 'unreadable' } })
      for (const command of names)
        expect(
          select(
            writeJsonText(
              encodeCommandCall(encoding, { command, intent: null, params: json('{}') as never }),
            ),
          ),
        ).toEqual({ ok: command })
    })

    it(`${encoding}: the one declaration enumerates exactly the commands`, () => {
      const schema = commandCallSchema(definition)
      const text = writeJsonText(schema)
      const value = JSON.parse(text) as {
        required: string[]
        properties: Record<string, { enum?: string[] }>
        additionalProperties: boolean
      }
      expect(value.required).toEqual(['command'])
      expect(value.properties['command']?.enum).toEqual(names)
      expect(value.additionalProperties).toBe(encoding === 'flat')
      expect(Object.keys(value.properties)).toEqual(
        encoding === 'wrapped' ? ['command', 'params'] : ['command', 'path'],
      )
    })

    it(`${encoding}: every example in the menu decodes to its own command`, () => {
      for (const command of names) {
        const example = commandExample(definition, command)
        expect(example.startsWith(`${definition.name} `)).toBe(true)
        expect(commandMenu(definition)).toContain(
          `${command} ${commandSignature(
            definition.commands.find(item => item.name === command)!.parameters,
          )}`,
        )
      }
    })

    it(`${encoding}: the codec arguments are the parameters of the admitted command`, () => {
      const call = writeJsonText(
        encodeCommandCall(encoding, {
          command: 'read',
          intent: null,
          params: json('{"path":"a.txt"}') as never,
        }),
      )
      const args = (effective: string, complete = true) => ({
        original: effective,
        effective,
        complete,
      })
      expect(commandArguments(definition, 'read', args(call))).toEqual({
        ok: { ...args(call), effective: '{"path":"a.txt"}' },
      })
      expect(commandArguments(definition, 'shell', args(call))).toEqual({
        failure: { kind: 'invalid', reason: 'the call names "read" but "shell" was admitted' },
      })
      expect(commandArguments(definition, 'read', args('{"command":"nope"}'))).toEqual({
        failure: { kind: 'invalid', reason: 'there is no command "nope"' },
      })
      const partial = args('{"command":"re', false)
      expect(commandArguments(definition, 'read', partial)).toEqual({ ok: partial })
    })

    it(`${encoding}: registration keeps the author codec, so registering an operation again changes nothing`, () => {
      const operation = defineToolOperation({
        parameters: { kind: 'declared', value: parameters() },
        returns: ordinaryReturns,
        author: ordinaryAuthor(),
      })
      if ('failure' in operation) throw new Error(operation.failure.reason)
      const register = (read: typeof operation.ok) =>
        defineCommandTool({
          implementation: declaration(),
          encoding,
          commands: { read: { summary: 'Read.', operation: read } },
        })
      const first = register(operation.ok)
      if ('failure' in first) throw new Error(first.failure.reason)
      const slot = readToolRegistration(first.ok)
      if (slot?.kind !== 'commands') throw new Error('commands')
      const author = slot.operations[0]![1].author
      expect(author).toBe(readToolOperation(operation.ok)?.author)
    })
  }

  it('derives the signature from the schema: required, optional with ?, choices with =a|b', () => {
    const parameters = {
      kind: 'declared' as const,
      value: {
        vocabulary: { owner: 'o', name: 'n', revision: '1', digest: 'd' },
        descriptions: [],
        schema: json(
          '{"type":"object","required":["path","mode"],"properties":{"path":{"type":"string"},"mode":{"type":"string","enum":["create","replace"]},"limit":{"type":"integer"},"kind":{"enum":["a","b"]}}}',
        ),
      },
    }
    expect(commandSignature(parameters)).toBe('{path, mode=create|replace, limit?, kind?=a|b}')
    expect(commandSignature({ kind: 'executor-owned' })).toBe('{…}')
  })

  it('names the reason and repeats the menu in a rejection text', () => {
    const definition = withEncoding('wrapped')
    const text = describeCommandCallRejection(definition, {
      kind: 'command-unknown',
      command: 'x',
    })
    expect(text.split('\n')[0]).toBe('files: there is no command "x".')
    expect(text).toContain(commandMenu(definition))
  })

  it('rejects a flat definition whose command declares a command field', () => {
    const definition = withEncoding('flat')
    const first = definition.commands[0]
    if (first?.parameters.kind !== 'declared') throw new Error('declared')
    const clash = {
      ...definition,
      commands: [
        {
          ...first,
          parameters: {
            kind: 'declared' as const,
            value: {
              ...first.parameters.value,
              schema: json('{"type":"object","properties":{"command":{}}}'),
            },
          },
        },
      ],
    }
    expect(judgeToolDefinition(clash)).toMatchObject({
      failure: { field: 'commands', reason: `flat-conflict:${first.name}` },
    })
    const mixed = {
      ...clash,
      commands: [
        {
          ...clash.commands[0]!,
          parameters: {
            kind: 'declared' as const,
            value: {
              ...first.parameters.value,
              schema: json('{"type":"object","properties":{"path":{},"command":{}}}'),
            },
          },
        },
      ],
    }
    expect(judgeToolDefinition(mixed)).toMatchObject({
      failure: { reason: `flat-conflict:${first.name}` },
    })
    const empty = {
      ...clash,
      commands: [
        {
          ...clash.commands[0]!,
          parameters: {
            kind: 'declared' as const,
            value: { ...first.parameters.value, schema: json('{"type":"object"}') },
          },
        },
      ],
    }
    expect(judgeToolDefinition(empty)).toHaveProperty('ok')
    expect(judgeToolDefinition(definition)).toMatchObject({
      failure: { reason: 'flat-conflict:shell' },
    })
    expect(judgeToolDefinition({ ...clash, encoding: 'wrapped' })).toHaveProperty('ok')
  })
})

describe('the exact texts of a call', () => {
  const wrapped = withEncoding('wrapped')
  const flat = withEncoding('flat')
  const bare = (definition: Commands): Commands => ({
    ...definition,
    commands: [
      {
        ...definition.commands[0]!,
        parameters: { kind: 'declared', value: parameters([]) },
      },
    ],
  })

  it('writes each example in the call form of the encoding', () => {
    expect(commandExample(wrapped, 'read')).toBe('files {"command": "read", "params": {path?}}')
    expect(commandExample(flat, 'read')).toBe('files {"command": "read", path?}')
    expect(commandExample(wrapped, 'shell')).toBe('files {"command": "shell", "params": {…}}')
    expect(commandExample(flat, 'shell')).toBe('files {"command": "shell", …}')
    expect(commandExample(wrapped, 'nope')).toBe('files {"command": "nope", "params": {…}}')
    expect(commandExample(bare(flat), 'read')).toBe('files {"command": "read"}')
    expect(commandExample(bare(wrapped), 'read')).toBe('files {"command": "read", "params": {}}')
  })

  it('writes the menu: the call form, then one line per command', () => {
    const legend = 'In signatures, ? marks an optional field and a|b lists the allowed values.'
    expect(commandMenu(wrapped)).toBe(
      `Call with {"command": <name>, "params": {…fields}}. ${legend}\nread {path?} - Read a file.\nshell {…} - Run a command.`,
    )
    expect(commandMenu(flat).split('\n')[0]).toBe(
      `Call with {"command": <name>, …fields}. ${legend}`,
    )
  })

  it('writes the call schema of each encoding', () => {
    expect(writeJsonText(commandCallSchema(wrapped))).toBe(
      '{"type":"object","required":["command"],"properties":{"command":{"type":"string","enum":["read","shell"]},"params":{"type":"object"}},"additionalProperties":false}',
    )
    expect(writeJsonText(commandCallSchema(flat))).toBe(
      '{"type":"object","required":["command"],"properties":{"command":{"type":"string","enum":["read","shell"]},"path":{"type":"string"}},"additionalProperties":true}',
    )
  })

  it('offers the line that says why where a command may go to the background or makes another call', () => {
    const offered = (more: object) => {
      const commands = wrapped.commands.map(item =>
        item.name === 'read' ? { ...item, ...more } : item,
      )
      const schema = JSON.parse(writeJsonText(commandCallSchema({ ...wrapped, commands }))) as {
        properties: object
      }
      return Object.keys(schema.properties)
    }
    const all = ['command', 'intent', 'params']
    expect(offered({ background: { unless: [] } })).toEqual(all)
    expect(offered({ carries: true })).toEqual(all)
    expect(offered({ carries: false })).toEqual(['command', 'params'])
  })

  it('a flat schema names each field of each command once, and leaves a field two commands shape differently open', () => {
    const [read] = flat.commands
    if (read === undefined) throw new Error('fixture')
    const shaped = (name: string, schema: string): Commands['commands'][number] => ({
      ...read,
      name,
      parameters: {
        kind: 'declared',
        value: { ...parameters([]), schema: json(schema) },
      },
    })
    const several: Commands = {
      ...flat,
      commands: [
        shaped('run', '{"type":"object","properties":{"code":{"type":"string"},"input":{}}}'),
        shaped(
          'show',
          '{"type":"object","properties":{"name":{"type":"string"},"code":{"type":"string"}}}',
        ),
        shaped('count', '{"type":"object","properties":{"name":{"type":"integer"}}}'),
        shaped('bare', '{"type":"object"}'),
      ],
    }
    const properties = (
      JSON.parse(writeJsonText(commandCallSchema(several))) as {
        properties: Record<string, unknown>
      }
    ).properties
    expect(properties).toEqual({
      command: { type: 'string', enum: ['run', 'show', 'count', 'bare'] },
      code: { type: 'string' },
      input: {},
      name: {},
    })
    const nested = JSON.parse(writeJsonText(commandCallSchema({ ...several, encoding: 'wrapped' })))
    expect(Object.keys((nested as { properties: object }).properties)).toEqual([
      'command',
      'params',
    ])
  })

  it('writes the guide of the tool, or of one command in full, each followed by the tool guide', () => {
    const guided = { ...wrapped, guide: 'Paths are absolute.' }
    expect(commandGuide(wrapped)).toBe(commandMenu(wrapped))
    expect(commandGuide(guided)).toBe(`${commandMenu(wrapped)}\nPaths are absolute.`)
    expect(commandGuide(guided, 'nope')).toBe(commandGuide(guided))
    expect(commandGuide(guided, 'shell')).toBe(
      [
        'Usage: files {"command": "shell", "params": {…}}',
        'Run a command.',
        'Returns ToolResult. Model body: text.',
        'Return contract: {"owner":"test-owner","name":"ToolResult","revision":"1","digest":"sha256:ToolResult"}',
        'Body codec: {"owner":"test-owner","name":"utf8","revision":"1","digest":"sha256:utf8"}',
        'Offloading policy: {"inline":{"kind":"system"},"retention":{"kind":"system"}}',
        'Paths are absolute.',
      ].join('\n'),
    )
    const read = commandGuide(guided, 'read').split('\n')
    expect(read.slice(0, 2)).toEqual([
      'Usage: files {"command": "read", "params": {path?}}',
      'Read a file.',
    ])
    expect(read[2]).toMatch(/^JSON Schema: \{"type":"object"/)
    expect(read.at(-1)).toBe('Paths are absolute.')
  })

  it('names an arguments rejection by tool and command, then gives the guide of the command', () => {
    expect(describeCommandArgumentsRejection(wrapped, 'shell', 'missing-field:x')).toBe(
      `files shell: missing-field:x.\n${commandGuide(wrapped, 'shell')}`,
    )
  })

  it('takes a guide only when it is not blank, and carries it from registration to the facts', () => {
    expect(judgeToolDefinition({ ...wrapped, guide: 'Rules.' })).toHaveProperty('ok')
    expect(judgeToolDefinition({ ...wrapped, guide: ' ' })).toMatchObject({
      failure: { field: 'guide' },
    })
    const operation = defineToolOperation({
      parameters: { kind: 'declared', value: parameters() },
      returns: ordinaryReturns,
      author: ordinaryAuthor(),
    })
    if ('failure' in operation) throw new Error(operation.failure.reason)
    const tool = defineCommandTool({
      implementation: declaration(),
      encoding: 'wrapped',
      guide: 'Rules.',
      commands: { read: { summary: 'Read.', operation: operation.ok } },
    })
    if ('failure' in tool) throw new Error(tool.failure.reason)
    expect(tool.ok.facts.implements).toMatchObject({ kind: 'commands', guide: 'Rules.' })
  })

  it('names every rejection with its fixed reason', () => {
    const first = (rejection: Parameters<typeof describeCommandCallRejection>[1]) =>
      describeCommandCallRejection(wrapped, rejection).split('\n')[0]
    expect(first({ kind: 'unreadable', reason: 'syntax' })).toBe(
      'files: the arguments are not JSON (syntax).',
    )
    expect(first({ kind: 'not-object' })).toBe('files: the arguments are not a JSON object.')
    expect(first({ kind: 'command-missing' })).toBe('files: the arguments name no command.')
    expect(first({ kind: 'command-unknown', command: 'x' })).toBe('files: there is no command "x".')
    expect(first({ kind: 'extra-field', field: 'path' })).toBe(
      'files: "path" is not a call field; put command fields in "params".',
    )
    expect(first({ kind: 'field-conflict', field: 'path' })).toBe(
      'files: "path" is given both inside and outside "params"; give it once, inside "params".',
    )
    expect(first({ kind: 'params-not-object' })).toBe('files: "params" is not a JSON object.')
    expect(first({ kind: 'command-mismatch', command: 'read', admitted: 'shell' })).toBe(
      'files: the call names "read" but "shell" was admitted.',
    )
  })

  it('reads the command member wherever it stands, and only that member', () => {
    expect(selectCommandText(['read', 'shell'], '{"x":"read","command":"shell"}')).toEqual({
      ok: 'shell',
    })
  })

  it('derives a signature from any schema shape without failing', () => {
    const signature = (text: string) =>
      commandSignature({
        kind: 'declared',
        value: { vocabulary: wrapped.adoption, descriptions: [], schema: json(text) },
      })
    expect(signature('{"type":"object"}')).toBe('{}')
    expect(signature('{"type":"object","properties":{"flag":true,"kind":{"enum":[1,"a"]}}}')).toBe(
      '{flag?, kind?=a}',
    )
  })

  it('leaves the arguments of a function tool as they are', () => {
    const args = { original: '{"a":1}', effective: '{"a":1}', complete: true }
    expect(commandArguments(functionDefinition(), null, args)).toEqual({ ok: args })
  })
})

describe('the intent in the call envelope (design table: intent decoding)', () => {
  for (const encoding of COMMAND_CALL_ENCODINGS) {
    const source = withEncoding(encoding)
    const definition: Commands = {
      ...source,
      commands: source.commands.map(command =>
        command.name === 'shell' ? { ...command, background: { unless: [] } } : command,
      ),
    }
    const decode = (text: string) => decodeCommandCallText(definition, text)
    const call = (command: string, intent: unknown) =>
      writeJsonText(
        json(
          JSON.stringify(
            encoding === 'flat'
              ? { command, ...(intent === undefined ? {} : { intent }) }
              : { command, ...(intent === undefined ? {} : { intent }), params: {} },
          ),
        ),
      )
    const long = 'x'.repeat(INTENT_MAX_BYTES + 1)
    const wide = '意'.repeat(Math.floor(INTENT_MAX_BYTES / 3) + 1)

    it(`${encoding}: a command that may go to the background without an intent is refused with its usage`, () => {
      expect(decode(call('shell', undefined))).toEqual({
        failure: { kind: 'intent-missing', command: 'shell' },
      })
      const text = describeCommandCallRejection(definition, {
        kind: 'intent-missing',
        command: 'shell',
      })
      expect(text.split('\n')[0]).toBe(
        'files: "shell" needs "intent": one line saying why you make this call.',
      )
      expect(text).toContain(
        'Usage: files {"command": "shell", "intent": "<one line: why you make this call>"',
      )
    })

    it(`${encoding}: one line within the bound is the intent of either kind of command`, () => {
      expect(decode(call('shell', 'build the front end'))).toMatchObject({
        ok: { command: 'shell', intent: 'build the front end' },
      })
      expect(decode(call('read', 'look at the notes'))).toMatchObject({
        ok: { command: 'read', intent: 'look at the notes' },
      })
      expect(decode(call('shell', 'x'.repeat(INTENT_MAX_BYTES)))).toMatchObject({
        ok: { intent: 'x'.repeat(INTENT_MAX_BYTES) },
      })
    })

    it(`${encoding}: a command without background permission may leave the intent out`, () => {
      expect(decode(call('read', undefined))).toMatchObject({
        ok: { command: 'read', intent: null },
      })
    })

    it(`${encoding}: an empty, multi-line, oversized or non-text intent is refused for either kind`, () => {
      for (const command of ['shell', 'read']) {
        const refused = (intent: unknown, fault: string) =>
          expect(decode(call(command, intent))).toEqual({
            failure: { kind: 'intent-invalid', command, fault },
          })
        refused('', 'blank')
        refused('   ', 'blank')
        refused('one\ntwo', 'multiline')
        refused('one\rtwo', 'multiline')
        refused(long, 'too-long')
        refused(wide, 'too-long')
        refused(7, 'not-text')
        refused(null, 'not-text')
      }
      const text = describeCommandCallRejection(definition, {
        kind: 'intent-invalid',
        command: 'shell',
        fault: 'multiline',
      })
      expect(text.split('\n')[0]).toBe(
        `files: "intent" must be one line of text of at most ${INTENT_MAX_BYTES} bytes (multiline).`,
      )
      expect(text).toContain('Usage: files {"command": "shell", "intent":')
    })

    it(`${encoding}: the author never receives the intent`, () => {
      const text = call('shell', 'build the front end')
      const cut = commandArguments(definition, 'shell', {
        original: text,
        effective: text,
        complete: true,
      })
      expect(cut).toEqual({ ok: { original: text, effective: '{}', complete: true } })
    })
  }

  it('a flat command may not declare a field named intent', () => {
    const flat = withEncoding('flat')
    const first = flat.commands[0]!
    if (first.parameters.kind !== 'declared') throw new Error('declared')
    const clash = {
      ...flat,
      commands: [
        {
          ...first,
          parameters: {
            kind: 'declared' as const,
            value: {
              ...first.parameters.value,
              schema: json('{"type":"object","properties":{"intent":{"type":"string"}}}'),
            },
          },
        },
      ],
    }
    expect(judgeToolDefinition(clash)).toMatchObject({
      failure: { field: 'commands', reason: `flat-conflict:${first.name}` },
    })
  })

  it('the declaration lists intent only for a tool with a command that may go to the background', () => {
    const plain = withEncoding('wrapped')
    const mark = (definition: Commands) =>
      (
        JSON.parse(writeJsonText(commandCallSchema(definition))) as {
          properties: Record<string, unknown>
        }
      ).properties
    expect(Object.keys(mark(plain))).not.toContain('intent')
    const background: Commands = {
      ...plain,
      commands: plain.commands.map(command =>
        command.name === 'shell' ? { ...command, background: { unless: [] } } : command,
      ),
    }
    expect(mark(background).intent).toEqual({
      type: 'string',
      description: 'One line saying why you make this call. Required by the commands that say so.',
    })
    expect(commandMenu(background)).toContain(
      'The call also needs top-level "intent" (beside "command"): one line saying why you make it.',
    )
    expect(commandMenu(plain)).not.toContain('"intent"')
  })

  const cmd = (name: string, schema: string): Commands['commands'][number] => {
    const base = withEncoding('wrapped').commands[0]!
    if (base.parameters.kind !== 'declared') throw new Error('declared')
    const value = { ...base.parameters.value, schema: json(schema) }
    return { ...base, name, parameters: { kind: 'declared', value } }
  }

  it('derives isomorphic wrapped params.anyOf preserving optional top-level fields, oneOf/nullable/default signatures, scalarUnion, smallRequiredStruct, smallLeafStruct, and deep non-help optional minLength', () => {
    const plain = withEncoding('wrapped')
    const withHelp: Commands = {
      ...plain,
      commands: [
        cmd(
          'help',
          '{"type":"object","properties":{"name":{"type":"string","enum":["help","save","capture","nth","complex"]}}}',
        ),
        cmd(
          'save',
          '{"type":"object","required":["path","ref"],"properties":{"path":{"type":"string","minLength":1},"mode":{"type":"string","enum":["create","replace"],"default":"create"},"note":{"type":"string","minLength":1},"ref":{"type":"object","required":["storage","key"],"properties":{"storage":{"type":"string","minLength":1},"key":{"type":"string","minLength":1}}}}}',
        ),
        cmd(
          'capture',
          '{"type":"object","properties":{"screen":{"anyOf":[{"type":"string"},{"type":"null"}]},"region":{"type":"object","required":["x","y","width","height"],"properties":{"x":{"type":"integer","minimum":0},"y":{"type":"integer","minimum":0},"width":{"type":"integer","minimum":1},"height":{"type":"integer","minimum":1}}}}}',
        ),
        cmd(
          'nth',
          '{"type":"object","required":["ordinal"],"properties":{"ordinal":{"oneOf":[{"type":"integer","minimum":1},{"const":"last"}]}}}',
        ),
        cmd(
          'complex',
          '{"oneOf":[{"type":"object","required":["kind","ref"],"properties":{"kind":{"const":"result"},"ref":{"type":"string"},"after":{"anyOf":[{"type":"string"},{"type":"null"}]},"deepUnion":{"oneOf":[{"type":"object","properties":{"a":{"type":"string"}}},{"type":"object","properties":{"b":{"type":"integer"}}}]}}},{"type":"object","required":["kind","ref"],"properties":{"kind":{"const":"invocation"},"ref":{"type":"string"}}}]}',
        ),
      ],
    }

    const menu = commandMenu(withHelp)
    expect(menu).toContain('save {path, mode?=create|replace, note?, ref} - ')
    expect(menu).toContain('capture {screen?, region?} - ')
    expect(menu).toContain('nth {ordinal} - ')
    expect(menu).toContain('complex {kind=result|invocation, ref, after?, deepUnion?} - ')

    const parsed = JSON.parse(writeJsonText(commandCallSchema(withHelp))) as {
      properties: { params: { anyOf: Array<{ properties?: Record<string, unknown> }> } }
    }
    const paramsText = JSON.stringify(parsed.properties.params)
    expect(paramsText).not.toContain('"enum":["help","save"')
    expect(paramsText).toContain('"note":{"type":"string"}')
    expect(paramsText).toContain('"storage":{"type":"string"}')
    expect(paramsText).toContain('"width":{"type":"integer","minimum":1}')
    expect(paramsText).toContain(
      '"ordinal":{"anyOf":[{"type":"integer","minimum":1},{"const":"last"}]}',
    )
    expect(paramsText).toContain('"deepUnion":{"type":"object"}')

    const schemaTopFields = new Set(
      parsed.properties.params.anyOf.flatMap(branch => Object.keys(branch.properties ?? {})),
    )
    for (const c of withHelp.commands) {
      if (c.name === 'help') continue
      const sig = commandSignature(c.parameters)
      const names = sig
        .slice(1, -1)
        .split(',')
        .map(s => s.trim().split(/[?=]/)[0]!)
        .filter(Boolean)
      for (const n of names) expect(schemaTopFields.has(n), `${c.name}.${n}`).toBe(true)
    }

    const noHelp: Commands = {
      ...plain,
      commands: [
        cmd(
          'ask',
          '{"type":"object","required":["label"],"properties":{"label":{"type":"string","minLength":1},"diagram":{"type":"string","minLength":1,"maximum":9007199254740991},"items":{"type":"array","minItems":1,"maxItems":4,"items":{"type":"string"}}}}',
        ),
      ],
    }
    const noHelpText = writeJsonText(commandCallSchema(noHelp))
    expect(noHelpText).toContain('"diagram":{"type":"string","minLength":1}')
    expect(noHelpText).not.toContain('9007199254740991')
    expect(noHelpText).toContain('"label":{"type":"string"}')
    expect(noHelpText).toContain('"minItems":1,"maxItems":4')
    expect(noHelpText).toContain('"anyOf"')

    const allRequiredNoHelp: Commands = {
      ...plain,
      commands: [
        cmd('only', '{"type":"object","required":["id"],"properties":{"id":{"type":"string"}}}'),
      ],
    }
    expect(writeJsonText(commandCallSchema(allRequiredNoHelp))).not.toContain('"anyOf"')

    const boundaryHelp: Commands = {
      ...plain,
      commands: [
        cmd('help', '{"type":"object","properties":{"name":{"type":"string"}}}'),
        cmd(
          'bounds',
          '{"type":"object","required":["req5","req6","edits"],"properties":{"req5":{"type":"object","properties":{"a":{"type":"object","properties":{"z":{"type":"string"}}},"b":{"type":"array","items":{"type":"string"}},"c":{"type":"string"},"d":{"type":"string"},"e":{"type":"string"}}},"req6":{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"string"},"c":{"type":"string"},"d":{"type":"string"},"e":{"type":"string"},"f":{"type":"string"}}},"optLeaf4":{"type":"object","properties":{"a":{"type":"integer","exclusiveMinimum":0,"exclusiveMaximum":10},"b":{"type":"string"},"c":{"type":"string"},"d":{"type":"string"}}},"optLeaf5":{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"string"},"c":{"type":"string"},"d":{"type":"string"},"e":{"type":"string"}}},"optNested":{"type":"object","properties":{"a":{"type":"object","properties":{"x":{"type":"string"}}}}},"u5":{"oneOf":[{"const":"a"},{"const":"b"},{"const":"c"},{"const":"d"},{"const":"e"}]},"uHetero":{"oneOf":[{"type":"object","properties":{"a":{"type":"string"}}},{"type":"integer"}]},"edits":{"type":"array","items":{"type":"object","required":["path"],"properties":{"path":{"type":"string"}}}},"bigArr":{"type":"array","items":{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"string"},"c":{"type":"string"},"d":{"type":"string"},"e":{"type":"string"}}}}}}',
        ),
      ],
    }
    const boundaryText = writeJsonText(commandCallSchema(boundaryHelp))
    expect(boundaryText).toContain(
      '"req5":{"type":"object","properties":{"a":{"type":"object"},"b":{"type":"array","items":{"type":"string"}},',
    )
    expect(boundaryText).toContain('"req6":{"type":"object"}')
    expect(boundaryText).toContain(
      '"optLeaf4":{"type":"object","properties":{"a":{"type":"integer","exclusiveMinimum":0,"exclusiveMaximum":10}',
    )
    expect(boundaryText).toContain('"optLeaf5":{"type":"object"}')
    expect(boundaryText).toContain('"optNested":{"type":"object"}')
    expect(boundaryText).toContain('"u5":{"type":"string"}')
    expect(boundaryText).toContain('"uHetero":{"type":"string"}')
    expect(boundaryText).toContain(
      '"edits":{"type":"array","items":{"type":"object","required":["path"],"properties":{"path":{"type":"string"}}}}',
    )
    expect(boundaryText).toContain('"bigArr":{"type":"array","items":{"type":"object"}}')

    const extraCases: Commands = {
      ...plain,
      commands: [
        cmd(
          'extra',
          '{"anyOf":[{"type":"object","required":["defReq","nullReq","u4","arr4"],"properties":{"defReq":{"type":"string","default":"x"},"nullReq":{"anyOf":[{"type":"string","enum":["p","q"]},{"type":"null"}]},"u4":{"oneOf":[{"const":"1"},{"const":"2"},{"const":"3"},{"const":"4"}]},"arr4":{"type":"array","items":{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"string"},"c":{"type":"string"},"d":{"type":"string"}}}},"optArr4":{"type":"array","items":{"type":"object","properties":{"a":{"type":"string"}}}},"scalarArr":{"type":"array","items":{"type":"integer","minimum":1,"maximum":1000000000}},"partialStruct":{"type":"object","properties":{"leaf":{"type":"string"},"nested":{"type":"object","properties":{"z":{"type":"string"}}}}}}},{"type":"object","required":["defReq","onlyInSecond"],"properties":{"defReq":{"type":"string"},"onlyInSecond":{"type":"null"}}},{"type":"object"}]}',
        ),
        cmd('help', '{"type":"object","properties":{}}'),
      ],
    }
    const extraSig = commandSignature(extraCases.commands[0]!.parameters)
    expect(extraSig).toBe(
      '{defReq?, nullReq?, u4?, arr4?, optArr4?, scalarArr?, partialStruct?, onlyInSecond?}',
    )
    const extraSchema = writeJsonText(commandCallSchema(extraCases))
    expect(extraSchema).toContain('"required":["nullReq","u4","arr4"]')
    expect(extraSchema).toContain('"defReq":{"type":"string"}')
    expect(extraSchema).toContain('"nullReq":{"type":"string","enum":["p","q"]}')
    expect(extraSchema).toContain(
      '"u4":{"anyOf":[{"const":"1"},{"const":"2"},{"const":"3"},{"const":"4"}]}',
    )
    expect(extraSchema).toContain('"arr4":{"type":"array","items":{"type":"object","properties":{')
    expect(extraSchema).toContain('"optArr4":{"type":"array","items":{"type":"object"}}')
    expect(extraSchema).toContain(
      '"scalarArr":{"type":"array","items":{"type":"integer","minimum":1,"maximum":1000000000}}',
    )
    expect(extraSchema).toContain('"partialStruct":{"type":"object"}')

    const deepNoHelp: Commands = {
      ...plain,
      commands: [
        cmd(
          'deep',
          '{"type":"object","required":["nested","withDefault","nullableOnly"],"properties":{"nested":{"oneOf":[{"type":"string"},{"type":"integer"}]},"withDefault":{"type":"string","default":"d"},"nullableOnly":{"anyOf":[{"type":"string"},{"type":"null"}]},"deepArr":{"type":"array","items":{"type":"object","properties":{"a":{"type":"string"},"b":{"type":"string"},"c":{"type":"string"},"d":{"type":"string"},"e":{"type":"string"}}}},"emptyObj":{"type":"object","properties":{}},"implicitObj":{"required":["k","ghost"],"properties":{"k":{"type":"string"}}},"badMin":{"type":"string","minimum":"bad"},"untyped":{}}}',
        ),
        cmd('emptyCmd', '{"type":"object","properties":{}}'),
      ],
    }
    expect(commandSignature(deepNoHelp.commands[0]!.parameters)).toBe(
      '{nested, withDefault?, nullableOnly?, deepArr?, emptyObj?, implicitObj?, badMin?, untyped?}',
    )
    const deepText = writeJsonText(commandCallSchema(deepNoHelp))
    expect(deepText).toContain('"nested":{"anyOf":[{"type":"string"},{"type":"integer"}]}')
    expect(deepText).toContain('"deepArr":{"type":"array","items":{"type":"object","properties":{')
    expect(deepText).toContain('"emptyObj":{"type":"object"}')
    expect(deepText).toContain(
      '"implicitObj":{"type":"object","required":["k"],"properties":{"k":{"type":"string"}}}',
    )
    expect(deepText).not.toContain('"bad"')
    expect(deepText).toContain('"untyped":{}')
  })

  it.each([
    ['says nothing', '{}', '{}'],
    ['is written elsewhere', '{"$ref":"#/$defs/ref"}', '{}'],
    ['is described only', '{"description":"any value"}', '{}'],
    [
      'is one of several of which one says nothing',
      '{"anyOf":[{"type":"object","properties":{"a":{"type":"string"}}},{}]}',
      '{}',
    ],
    [
      'is one of several of which one is a choice itself',
      '{"anyOf":[{"anyOf":[{"type":"string"},{"type":"object","properties":{"a":{}}}]},{"type":"array"}]}',
      '{}',
    ],
    [
      'is all of several objects',
      '{"allOf":[{"type":"object","properties":{"a":{"type":"string"}}},{"type":"object"}]}',
      '{"type":"object"}',
    ],
    ['is an object too deep to show', '{"type":"object"}', '{"type":"object"}'],
    ['is one of five words', '{"enum":["a","b","c","d","e"]}', '{"enum":["a","b","c","d","e"]}'],
    [
      'is all of several texts',
      '{"allOf":[{"type":"string"},{"maxLength":9}]}',
      '{"type":"string"}',
    ],
  ])('shortened, a field whose schema %s is given no type of its own making', (_, field, shown) => {
    const table: Commands = {
      ...withEncoding('wrapped'),
      commands: [
        cmd('set', `{"type":"object","required":["value"],"properties":{"value":${field}}}`),
        cmd('help', '{"type":"object","properties":{}}'),
      ],
    }
    expect(writeJsonText(commandCallSchema(table))).toContain(
      `"required":["value"],"properties":{"value":${shown}}`,
    )
  })

  it('names the items of an array it folds, as their type or as anything, so that no bounded array stands without them', () => {
    const plain = withEncoding('wrapped')
    const base = plain.commands[0]!
    if (base.parameters.kind !== 'declared') throw new Error('declared')
    const held = { type: 'object', properties: { a: { type: 'object', properties: {} } } }
    const list = (items: unknown) => ({ type: 'array', minItems: 1, maxItems: 9, items })
    const deep = {
      type: 'object',
      required: ['rows'],
      properties: {
        rows: list({
          type: 'object',
          required: ['refs', 'either'],
          properties: {
            refs: list({ type: 'string' }),
            either: list({ oneOf: [held, { type: 'string' }] }),
          },
        }),
      },
    }
    const command = (name: string, schema: unknown) => ({
      ...base,
      name,
      parameters: {
        kind: 'declared' as const,
        value: {
          ...(base.parameters as Extract<typeof base.parameters, { kind: 'declared' }>).value,
          schema: json(JSON.stringify(schema)),
        },
      },
    })
    const help = { type: 'object', properties: { name: { type: 'string' } } }
    const written = writeJsonText(
      commandCallSchema({ ...plain, commands: [command('help', help), command('keep', deep)] }),
    )
    expect(written).toContain(
      '"refs":{"type":"array","minItems":1,"maxItems":9,"items":{"type":"string"}}',
    )
    expect(written).toContain('"either":{"type":"array","minItems":1,"maxItems":9,"items":{}}')
  })

  const OBJECT = '{"type":"object"}'
  const TURNS = '[{"required":["path"]},{"required":["url"]}]'
  const PLACES = '"properties":{"path":{"type":"string"},"url":{"type":"string"}}'
  const fieldOf = (value: JsonValue, name: string): JsonValue => {
    if (value.kind !== 'object') throw new Error(`no object to have ${name}`)
    return value.entries.find(({ key }) => key === name)!.value
  }
  const paramsOf = (schema: string, help: boolean): string => {
    const commands = [cmd('open', schema), ...(help ? [cmd('help', OBJECT)] : [])]
    const shown = commandCallSchema({ ...withEncoding('wrapped'), commands })
    return writeJsonText(fieldOf(fieldOf(shown, 'properties'), 'params'))
  }

  // Beside a choice stands what holds for every branch of it: a branch that names no type has that one.
  it.each([
    ['anyOf', `{"type":"object",${PLACES},"anyOf":${TURNS}}`, `{"anyOf":[${OBJECT},${OBJECT}]}`],
    ['oneOf', `{"type":"object",${PLACES},"oneOf":${TURNS}}`, `{"anyOf":[${OBJECT},${OBJECT}]}`],
    ['fields', `{${PLACES},"anyOf":${TURNS}}`, `{"anyOf":[${OBJECT},${OBJECT}]}`],
    [
      'a type given by allOf',
      `{"allOf":[{"type":"object"}],"anyOf":${TURNS}}`,
      `{"anyOf":[${OBJECT},${OBJECT}]}`,
    ],
    [
      'a type or nothing',
      `{"type":["object","null"],"anyOf":${TURNS}}`,
      `{"anyOf":[${OBJECT},${OBJECT}]}`,
    ],
    [
      'the type of a text',
      '{"type":"string","anyOf":[{"pattern":"^a"},{"pattern":"^b"}]}',
      '{"anyOf":[{"type":"string"},{"type":"string"}]}',
    ],
    [
      'a list, whose items come along',
      '{"type":"array","items":{"type":"string"},"oneOf":[{"minItems":1},{"maxItems":9}]}',
      '{"anyOf":[{"type":"array","minItems":1,"items":{"type":"string"}},{"type":"array","maxItems":9,"items":{"type":"string"}}]}',
    ],
    [
      'a type that one branch narrows',
      '{"type":"number","anyOf":[{"type":"integer"},{"minimum":5}]}',
      '{"anyOf":[{"type":"integer"},{"type":"number","minimum":5}]}',
    ],
    [
      'a type, over one branch and null',
      '{"type":"object","anyOf":[{"title":"x"},{"type":"null"}]}',
      OBJECT,
    ],
    [
      'a type, over true',
      '{"type":"object","anyOf":[true,{"title":"x"}]}',
      `{"anyOf":[${OBJECT},${OBJECT}]}`,
    ],
    [
      'two types, neither chosen',
      `{"type":["object","string"],"anyOf":${TURNS}}`,
      '{"anyOf":[{},{}]}',
    ],
    ['no type', `{"anyOf":${TURNS}}`, '{"anyOf":[{},{}]}'],
  ])('a field that has a choice and beside it %s declares it in each branch', (_, field, shown) => {
    const schema = `{"type":"object","required":["v"],"properties":{"v":${field}}}`
    for (const help of [true, false])
      expect(paramsOf(schema, help)).toContain(`"required":["v"],"properties":{"v":${shown}}`)
  })

  it('the type beside a choice reaches the choices inside it, and the choice folded to one type', () => {
    const choice = `{"type":"object","anyOf":[{"anyOf":${TURNS}},{"$ref":"#/$defs/x"}]}`
    const field = (schema: string) =>
      `{"type":"object","required":["v"],"properties":{"v":${schema}}}`
    expect(paramsOf(field(choice), false)).toContain(
      `"v":{"anyOf":[{"anyOf":[${OBJECT},${OBJECT}]},${OBJECT}]}`,
    )
    expect(paramsOf(field(choice), true)).toContain(`"v":${OBJECT}`)
    const listed = `{"type":"array","items":{"type":"object",${PLACES},"anyOf":${TURNS}}}`
    expect(paramsOf(field(field(listed)), true)).not.toContain('{}')
  })

  it.each([
    ['a choice beside its type', `{"type":"object",${PLACES},"anyOf":${TURNS}}`],
    ['a choice alone', `{"anyOf":${TURNS}}`],
    ['nothing', '{}'],
    ['a name for what is written elsewhere', '{"$ref":"#/$defs/open"}'],
  ])('the parameters of a command are an object, where their schema writes %s', (_, schema) => {
    for (const help of [true, false]) expect(paramsOf(schema, help)).toBe(OBJECT)
  })

  it('folded to one type, a branch with fields is an object, and a branch of words and numbers is anything', () => {
    const folded = (one: string) =>
      paramsOf(
        `{"type":"object","required":["v"],"properties":{"v":{"anyOf":[${one},{"type":"object","properties":{"b":{}}}]}}}`,
        true,
      )
    expect(folded('{"properties":{"a":{"type":"string"}}}')).toContain(`"v":${OBJECT}`)
    expect(folded('{"enum":["a",1]}')).toContain('"v":{}')
    expect(folded('{"type":["string","null"]}')).toContain('"v":{}')
    expect(folded('{"enum":[{"a":1},"a"]}')).toContain('"v":{}')
  })

  it('maintains wrapped menu-to-schema top-level field isomorphism across 320 generated command tables', () => {
    const plain = withEncoding('wrapped')
    const base = plain.commands[0]!
    if (base.parameters.kind !== 'declared') throw new Error('declared')
    const baseVal = base.parameters.value
    let seed = 0x20261215
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }
    const distinct = new Set<string>()
    for (let trial = 0; trial < 320; trial += 1) {
      const hasHelp = (rand() & 1) === 1
      const cmdCount = 1 + (rand() % 4)
      const cmds: Commands['commands'][number][] = []
      if (hasHelp) {
        cmds.push({
          ...base,
          name: 'help',
          parameters: {
            kind: 'declared',
            value: {
              ...baseVal,
              schema: json('{"type":"object","properties":{"name":{"type":"string"}}}'),
            },
          },
        })
      }
      for (let c = 0; c < cmdCount; c += 1) {
        const fCount = 1 + (rand() % 4)
        const props: Record<string, unknown> = {}
        const req: string[] = []
        for (let f = 0; f < fCount; f += 1) {
          const fname = `f_${c}_${f}`
          const kindRoll = rand() % 5
          if (kindRoll === 0) props[fname] = { type: 'string', minLength: 1 }
          else if (kindRoll === 1)
            props[fname] = { anyOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'null' }] }
          else if (kindRoll === 2)
            props[fname] = { oneOf: [{ type: 'integer', minimum: 1 }, { const: 'last' }] }
          else if (kindRoll === 3)
            props[fname] = {
              type: 'object',
              required: ['k'],
              properties: { k: { type: 'integer', minimum: 0 } },
            }
          else
            props[fname] = {
              oneOf: [
                { type: 'object', properties: { x: { type: 'string' } } },
                { type: 'object', properties: { y: { type: 'number' } } },
              ],
            }
          if ((rand() & 1) === 1 && kindRoll !== 1) req.push(fname)
        }
        cmds.push({
          ...base,
          name: `cmd_${c}`,
          parameters: {
            kind: 'declared',
            value: {
              ...baseVal,
              schema: json(JSON.stringify({ type: 'object', required: req, properties: props })),
            },
          },
        })
      }
      const def: Commands = { ...plain, commands: cmds }
      const schemaStr = writeJsonText(commandCallSchema(def))
      distinct.add(schemaStr)
      const parsed = JSON.parse(schemaStr) as {
        properties: {
          params: {
            properties?: Record<string, unknown>
            anyOf?: Array<{ properties?: Record<string, unknown> }>
          }
        }
      }
      const p = parsed.properties.params
      const branches = p.anyOf ?? [p]
      const schemaFields = new Set(branches.flatMap(b => Object.keys(b.properties ?? {})))
      for (const command of cmds) {
        if (command.name === 'help') continue
        const sig = commandSignature(command.parameters)
        const sigFields = sig
          .slice(1, -1)
          .split(',')
          .map(s => s.trim().split(/[?=]/)[0]!)
          .filter(Boolean)
        for (const sf of sigFields) expect(schemaFields.has(sf)).toBe(true)
      }
    }
    console.info(`[command-call property] distinct_schemas=${distinct.size}`)
    expect(distinct.size).toBeGreaterThanOrEqual(200)
  })
})
