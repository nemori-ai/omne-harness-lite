import { expect, it } from 'vitest'
import { lentPortLines, lentPortPlace, type ShownPort } from '../src/ports-shown.ts'

const port = (over: Partial<ShownPort> = {}): ShownPort => ({
  side: 'server',
  key: 'models',
  methods: [{ name: 'chat', takes: { kind: 'json' }, answers: 'done with { reply }' }],
  ...over,
})
const shown = (one: ShownPort) => (lentPortPlace('plugin.ports/models', [one]) ?? []).join('\n')

it('tells whoever writes a plugin that a person allows a port first, and what it does until then', () => {
  expect(shown(port({ consent: '用你启用的模型' }))).toContain(
    'a person allows it first, on the page of the plugin: 用你启用的模型. Until then each call answers refused with not-allowed',
  )
  expect(shown(port())).not.toContain('allows it first')
})

it('names what a method takes in one line: what may be left out is marked, and an input of no names is only an input', () => {
  const text = { shape: { kind: 'text' } } as const
  const method = (name: string, takes: unknown) => ({ name, takes, answers: 'done' })
  const methods = [
    method('inspect', {
      kind: 'object',
      fields: { model: text, kind: { ...text, optional: true } },
    }),
    method('providers', { kind: 'object', fields: {} }),
    method('chat', { kind: 'json' }),
    method('take', 'whatever the domain says'),
  ]
  expect(lentPortLines('server', [port({ methods })]).slice(3)).toEqual([
    '  models.inspect({ model, kind? })',
    '  models.providers({})',
    '  models.chat(input)',
    '  models.take(input)',
  ])
})

it('says nothing of ports where none is lent', () => {
  expect(lentPortLines('client', [])).toEqual([])
})
