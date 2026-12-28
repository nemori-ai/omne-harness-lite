import { expect, it } from 'vitest'
import { lentPortPlace, type ShownPort } from '../src/ports-shown.ts'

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
