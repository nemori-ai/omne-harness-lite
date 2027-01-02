// @module-tag slow
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KEYS } from '../../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { pollUntil } from '../../support/poll.ts'
import { PERSON, person, reaches, startSlack } from './journey.ts'

const everyFile = (directory: string): readonly string[] =>
  readdirSync(directory, { recursive: true, withFileTypes: true }).flatMap(entry =>
    entry.isFile() ? [join(entry.parentPath, entry.name)] : [],
  )

describe('linking the company IM', () => {
  it(
    'a person presses once, fills in their name and two keys, and it is linked; a key that is wrong is named; neither key is anywhere to be read',
    { timeout: 240_000 },
    async () => {
      const slack = await startSlack()
      try {
        await onReleaseTree(
          { script: toolCallsThenText(() => []), ...reaches(slack.apiUrl) },
          async tree => {
            await tree.startSession('你好')
            const me = person(tree)
            const before = await me.accounts()
            expect(before.accounts).toEqual([])
            expect(before.platforms).toMatchObject([
              { platform: 'slack', keys: [{ item: 'appToken' }, { item: 'botToken' }] },
            ])

            const made = { outcome: 'succeeded', body: { account: 'slack' } }
            expect(await me.connects()).toEqual(made)
            expect(await me.connects()).toEqual(made)
            const empty = await me.stands('fault')
            expect(empty?.faults).toEqual(
              ['person', 'appToken', 'botToken'].map(what => ({ kind: 'key-missing', what })),
            )

            await me.fills('person', PERSON, false)
            await me.fills('appToken', KEYS.appToken, true)
            await me.fills('botToken', 'xoxb-of-somebody-else', true)
            // Until it is tried with both keys, it still stands as it did without them.
            await pollUntil(
              'the wrong key to be named',
              async () => (await me.accounts()).accounts[0]?.faults ?? [],
              faults =>
                faults.some(each => each.kind === 'key-refused' && each.what === 'botToken'),
            )

            await me.fills('botToken', KEYS.botToken, true)
            const linked = await me.stands('linked')
            expect(linked).toMatchObject({ platform: 'slack', faults: [] })

            const said = JSON.stringify([await me.accounts(), tree.serverOutput(), tree.records])
            const holding = (text: string) =>
              everyFile(tree.storageRoot).filter(file => readFileSync(file).includes(text))
            expect(holding(PERSON).length).toBeGreaterThan(0)
            for (const key of Object.values(KEYS)) {
              expect(said).not.toContain(key)
              expect(holding(key)).toEqual([])
            }
          },
        )
      } finally {
        await slack.close()
      }
    },
  )
})
