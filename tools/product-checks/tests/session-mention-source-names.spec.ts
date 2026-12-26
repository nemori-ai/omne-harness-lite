import { expect, it } from 'vitest'
import { RULES, sessionNoMentionSourceNames } from '../src/rules/index.ts'

const file = (path: string, text: string) => ({ path, text })
const declared = [
  file(
    'packages/workspace/workspace-mention-source/src/identity.ts',
    "export const NAME = mentionSourceName('workspace')",
  ),
  file('packages/media/media-adapters/src/x.ts', "mentionSourceName('media.delivered')"),
]
const lines = (path: string, text: string) =>
  sessionNoMentionSourceNames.check([...declared, file(path, text)]).map(({ line }) => line)
const UI = 'packages/session/session-ui/src/model/x.ts'

it('is in the standing rule set', () => {
  expect(RULES).toContain(sessionNoMentionSourceNames)
})

it.each([
  ["if (mention.source === 'workspace') open()"],
  ["const mention = { source: 'workspace', identity }"],
  ["switch (mention.source) { case 'workspace': open() }"],
  ["const isMedia = source !== 'media.delivered'"],
  ["const opened = openers['media.delivered']"],
  ["const own = mentionSourceName('session.fresh')"],
])('refuses in a member of the session: %s', text => {
  expect(lines(UI, text)).toEqual([1])
  expect(lines(UI.replace('packages/', ''), text)).toEqual([1])
  expect(lines(UI.replace('session-ui', 'session-contract'), text)).toEqual([1])
})

it.each([
  ['a word that names something else', UI, "const selection = { kind: 'workspace' }"],
  [
    'what the adapters bring',
    'packages/session/session-adapters/src/x.ts',
    "mentionSourceName('session.passages')",
  ],
  [
    'a test',
    'packages/session/session-access/tests/x.spec.ts',
    "const mention = { source: 'workspace' }",
  ],
  ['another domain', 'packages/drb/drb/src/x.ts', "const mention = { source: 'workspace' }"],
  ['a source nobody declared', UI, "const mention = { source: 'unknown' }"],
])('leaves alone %s', (_what, path, text) => {
  expect(lines(path, text)).toEqual([])
})
