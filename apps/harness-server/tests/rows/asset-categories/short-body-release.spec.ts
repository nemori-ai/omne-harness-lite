// @module-tag slow
// A body of a data category left short, or written with the wrong kind, is refused at the field (C203).
import { expect, it } from 'vitest'
import { runOmne } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

/** One category a person publishes as data, with the example its own authoring gives. */
type Case = Readonly<{
  category: string
  name: string
  example: Readonly<Record<string, unknown>>
  /** A wrong kind for each required field: text where an object goes, and the other way round. */
  wrong: Readonly<Record<string, unknown>>
}>

const CASES: readonly Case[] = [
  {
    category: 'mcp',
    name: 'mail',
    example: { name: 'mail', transport: 'streamable-http', auth: 'none' },
    wrong: { name: 1, transport: {}, auth: [] },
  },
  {
    category: 'converter',
    name: 'voice-check',
    example: {
      kind: 'voice',
      engine: 'whisper',
      parameters: {},
      egress: { kind: 'in-process' },
    },
    wrong: { kind: 2, engine: {}, parameters: 'none', egress: 'in-process' },
  },
  {
    category: 'web-search',
    name: 'mine',
    example: {
      engine: 'jina',
      protocolVersion: 1,
      target: 'https://s.jina.ai/',
      options: {},
      credentials: [{ item: 'apiKey', header: 'authorization', scheme: 'bearer' }],
    },
    wrong: {
      engine: [],
      protocolVersion: 'one',
      target: {},
      options: 'none',
      credentials: 'apiKey',
    },
  },
]

it(
  'a data body with a required field left out, or written as the wrong kind, is refused and the refusal names that field',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const omne = (...args: string[]) =>
        runOmne({ args, home: tree.home, server: `http://127.0.0.1:${tree.port}`, cwd: tree.home })
      const publish = async (one: Case, body: Readonly<Record<string, unknown>>) =>
        omne('asset', 'create', `${one.category}:${one.name}`, '--data', JSON.stringify(body))

      const wrong: string[] = []
      let checked = 0
      for (const one of CASES) {
        const whole = await publish(one, one.example)
        if (whole.status !== 0) {
          wrong.push(`${one.category}: its own example does not publish: ${whole.stdout}`)
          continue
        }
        for (const field of Object.keys(one.example)) {
          const { [field]: left, ...short } = one.example
          void left
          const missing = await publish(one, short)
          checked += 1
          if (missing.status === 0) wrong.push(`${one.category}: without ${field} it publishes`)
          else if (!missing.stdout.includes(field))
            wrong.push(`${one.category}: without ${field} it does not name it: ${missing.stdout}`)
          const mistyped = await publish(one, { ...one.example, [field]: one.wrong[field] })
          checked += 1
          if (mistyped.status === 0)
            wrong.push(`${one.category}: ${field} of the wrong kind publishes`)
          else if (!mistyped.stdout.includes(field))
            wrong.push(
              `${one.category}: ${field} of the wrong kind is not named: ${mistyped.stdout}`,
            )
        }
      }
      expect(wrong).toEqual([])
      console.log(`${String(checked)} bodies left short or mistyped: each refusal names the field`)
      expect(checked).toBeGreaterThan(20)
    })
    expect(exitCode).toBe(0)
  },
)
