// @module-tag slow
// Starts the release tree: whether an agent may install code that runs follows the run-code gate of OmneExtensions,
// while a skin goes on through the change gate (C305, AS-31).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { answerCard, pendingCard, setGate } from '../rows/authorization/release-flow-support.ts'
import { extensions } from '../support/planned-model.ts'
import { inWorkspace } from './support.ts'

const EXTENSIONS = { kind: 'asset', category: 'tool', name: 'OmneExtensions' } as const
const PLUGIN = JSON.stringify({
  schema: 1,
  name: 'clock',
  summary: 'Tells the time.',
  server: {
    members: [
      { point: 'access.protocols', key: 'clock/v1', module: 'protocol.js', export: 'make' },
    ],
  },
})
const PROTOCOL = `export const make = () => ({
  contract: { name: 'clock', major: 1, operations: { now: { effect: 'read', limit: 'small', body: { kind: 'object', fields: {} }, result: { kind: 'text' } } } },
  handlers: { now: async () => ({ outcome: 'succeeded', body: 'noon' }) },
})
`
const SKIN = JSON.stringify({
  schema: 1,
  name: 'calm',
  summary: 'A calm blue.',
  kind: 'skin',
  client: {
    members: [
      {
        point: 'shell.tokens',
        key: 'shell.app',
        data: { '--omne-accent': 'light-dark(#4d6bfe, #8fa3ff)' },
      },
    ],
  },
})

describe('an agent installing code that runs, under the run-code gate of OmneExtensions, on the release tree', () => {
  it(
    'when the gate asks, the card says which of it is code and where it runs; when it denies, a plugin is not published, and a skin is; disabling goes through change',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await inWorkspace(
        async (ask, tree, project, session) => {
          mkdirSync(join(project, 'work', 'clock'), { recursive: true })
          writeFileSync(join(project, 'work', 'clock', 'plugin.json'), PLUGIN)
          writeFileSync(join(project, 'work', 'clock', 'protocol.js'), PROTOCOL)
          mkdirSync(join(project, 'work', 'calm'), { recursive: true })
          writeFileSync(join(project, 'work', 'calm', 'plugin.json'), SKIN)
          await setGate(tree, EXTENSIONS, 'run-code', 'ask', 'gate-ask')
          const asked = ask([
            extensions('publish', {
              id: 'op-0',
              category: 'plugin',
              name: 'clock',
              dir: 'work/clock',
              brings: 'code',
            }),
          ])
          const card = await pendingCard(tree, session, 'the publish')
          expect(card.question).toMatchObject({ kind: 'release', gateTitle: '装上会运行的代码' })
          const said = JSON.stringify(card.question)
          expect(said).toContain('access.protocols「clock/v1」（服务端）')
          expect(said).toContain('loads on: server.')
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-allow')
          expect(await asked).toContain('done OmneExtensions publish')

          await setGate(tree, EXTENSIONS, 'run-code', 'deny', 'gate-deny')
          const denied = await ask([
            extensions('publish', {
              id: 'op-1',
              category: 'plugin',
              name: 'clock-2',
              dir: 'work/clock',
              brings: 'code',
            }),
          ])
          expect(denied).toContain(
            'The tool call did not run: a rule or a prohibition does not allow it. Making it again will not help: take another way, or tell the person what you need it for.',
          )
          expect(denied).not.toContain('done OmneExtensions publish')
          const skin = await ask([
            extensions('publish', {
              id: 'op-2',
              category: 'skin',
              name: 'calm',
              dir: 'work/calm',
              brings: 'data',
            }),
          ])
          expect(skin).toContain('done OmneExtensions publish')
          const off = await ask([
            extensions('disable', { id: 'op-3', category: 'skin', name: 'calm' }),
          ])
          expect(off).toContain('done OmneExtensions disable')
        },
        { permission: 'auto_permission' },
      )
    },
  )
})
