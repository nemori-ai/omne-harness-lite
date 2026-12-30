// @module-tag slow
// Starts the release tree: what the researcher starts with, and what it is told of the page of a report.
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import {
  cliOk,
  direct,
  plan,
  plannedStep,
  planner,
  skills,
  type PlannedCall,
} from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const RESEARCHER = "You are OMNE's researcher."
/** A model that the scripted gateway can answer as; the researcher's own default is none. */
const MODEL = 'openai/gpt-6-luna'
const PAGE = 'deep-research/report/web-page'
const HOUSE = 'What our purchasing asks of every supplier.'

/** The last thing the model was told of the switch; null when it was told nothing of it. */
const toldOfPage = (asked: Asked | undefined): string | null =>
  [...(asked?.transcript ?? '').matchAll(/"wanted":(true|false)/gu)].at(-1)?.[1] ?? null

async function publishSkill(tree: ReleaseTree, name: string, description: string): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'deep-research-release-')))
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\nAsk for three years of accounts.\n`,
  )
  await cliOk(tree, ['asset', 'create', `skill:${name}`, '--dir', dir])
}

it(
  'the researcher starts with what the tenant holds beside its own, is told whether the page of a report is wanted as a person switches it for one conversation or for all, and tells no other session (DR-4, DR-6)',
  { tags: ['slow'], timeout: 240_000 },
  async () => {
    const requests: Asked[] = []
    const script = toolCallsByRequest(asked => {
      requests.push(asked)
      return plannedStep(asked)
    })
    const exitCode = await onReleaseTree(
      {
        script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      },
      async tree => {
        const sessionOf = async (definition: string) =>
          String(
            (await cliOk(tree, ['create-session', '--definition', definition, '--model', MODEL]))
              .body['session'],
          )
        /** The requests of one run, those of the sessions it hands work to among them. */
        const say = async (session: string, ...calls: readonly PlannedCall[]) => {
          const ended = async () =>
            (await historyOf(tree, session)).filter(({ kind }) => kind === 'run.terminal').length
          const [before, runs] = [requests.length, await ended()]
          const text = calls.length === 0 ? 'hi' : plan(calls)
          await cliOk(tree, ['send-input', '--session', session, '--text', text])
          await pollUntil('the run to end', ended, count => count > runs)
          return requests.slice(before)
        }
        const settings = async (session: string) => {
          const { body } = await cliOk(tree, ['list-session-settings', '--session', session])
          return JSON.stringify(body)
        }
        const set = (session: string, ...value: readonly string[]) =>
          cliOk(tree, ['set-session-setting', '--session', session, '--setting', PAGE, ...value])

        const other = await sessionOf('general-purpose')
        await publishSkill(tree, 'supplier-check', HOUSE)
        const session = await sessionOf('deep-research')
        const [first] = await say(session)
        expect(first?.system).toContain(RESEARCHER)
        expect(first?.system).toContain(`- supplier-check: ${HOUSE}`)
        expect(first?.system).toContain('- research-question: ')
        expect(first?.system).not.toContain('- skin-authoring: ')
        expect(toldOfPage(first)).toBe('true')
        expect(await settings(session)).toContain('设计网页要多花一笔钱')

        await set(session, '--value', 'false')
        expect(toldOfPage((await say(session))[0])).toBe('false')
        const untouched = await sessionOf('deep-research')
        expect(toldOfPage((await say(untouched))[0])).toBe('true')

        await publishSkill(tree, 'came-later', 'Arrived while the session was open.')
        expect((await say(session))[0]?.system).toContain('- came-later: ')

        const handed = direct('Agents', {
          command: 'dispatch',
          intent: 'research one part',
          params: {
            mode: 'delegate',
            agent: 'deep-research',
            model: MODEL,
            instruction: 'One part.',
          },
        })
        await say(untouched, handed)
        const isChild = ({ transcript }: Asked) =>
          transcript.includes('One part.') && !transcript.includes('PLAN ')
        const child = await pollUntil(
          'the one it hands work to to start',
          async () => requests.find(isChild),
          found => found !== undefined,
        )
        expect(child?.system).toContain(RESEARCHER)
        expect(toldOfPage(child)).toBeNull()

        // The one that handed the work out may go on meanwhile: the request is told apart by its agent.
        const elsewhere = (await say(other)).find(({ system }) => !system.includes(RESEARCHER))
        expect(elsewhere?.system).toContain("OMNE's general-purpose agent")
        expect(toldOfPage(elsewhere)).toBeNull()
        expect(await settings(other)).not.toContain('web-page')
        const refused = await tree.cli(
          ['set-session-setting', '--session', other, '--setting', PAGE].concat('--value', 'false'),
        )
        expect(refused.status).not.toBe(0)
        expect(refused.stdout).toContain('not-found')

        const report = await planner(tree)(await sessionOf('coding'), [
          skills('read', { skill: 'research-report' }),
        ])
        const directory = /^directory=(.+)$/mu.exec(report)?.[1] ?? ''
        expect(existsSync(join(directory, 'scripts/report.mjs')), directory).toBe(true)
      },
    )
    expect(exitCode).toBe(0)
  },
)
