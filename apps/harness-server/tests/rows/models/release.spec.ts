// @module-tag slow
// Starts the release tree: an agent reads the models of its tenant with Models, which it calls directly, and
// finds what a person reads in list-models.
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { planner, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { models } from './support.ts'

type Line = Readonly<Record<string, unknown>>
type Listed = Readonly<{
  route: string
  selectable: boolean
  reasons: readonly string[]
  enabled?: boolean
  credential: string
  input: readonly string[]
  output: readonly string[]
}>

/** Each answer of Models search in what the agent was given: the JSON after its head line. */
function searches(said: string): Line[] {
  const found: Line[] = []
  for (const match of said.matchAll(/done Models search\n(\{.*\})/gu))
    found.push(JSON.parse(match[1] ?? '{}') as Line)
  return found
}

// A line of Models as a person's list writes it: Models adds the provider and the kind, and a missing key to the reasons.
const asListed = (line: Line) => ({
  route: line['model'],
  selectable: line['usable'],
  reasons: line['why'] ?? [],
  enabled: line['enabled'],
  credential: line['key'],
  input: line['input'],
  output: line['output'],
})
const asLine = (item: Listed) => ({
  route: item.route,
  selectable: item.selectable && item.credential !== 'missing',
  reasons: [...item.reasons, ...(item.credential === 'missing' ? ['no-key'] : [])],
  enabled: item.enabled ?? true,
  credential: item.credential,
  input: item.input,
  output: item.output,
})

describe('the Models tool on the release tree (C1, C2)', () => {
  it(
    'an agent finds the models of its tenant as a person lists them, kind by kind, and no key in the answers',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const options = { script: plannedFollowing, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const said = await planner(tree)(
          session,
          [models('search', { kind: 'llm' })],
          [models('search', { kind: 'decisions' })],
          [models('search', { kind: 'live' })],
          [models('providers')],
        )
        const answers = searches(said)
        expect(answers).toHaveLength(3)
        const tenant = tenantOf(savedTenant(tree.home))
        for (const [index, kind] of (['llm', 'decisions', 'live'] as const).entries()) {
          const listed = await tree.clients.model['list-models']({ tenant, kind })
          if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
          const person = (listed.body.models as readonly Listed[]).map(asLine)
          const agent = ((answers[index]?.['models'] ?? []) as Line[]).map(asListed)
          expect(agent, kind).toEqual(person)
          expect(person.length, kind).toBeGreaterThan(0)
        }
        expect(said).toContain('done Models providers')
        expect(said).not.toMatch(/sk-[A-Za-z0-9_-]{12,}|"apiKey"|Bearer /u)
      })
      expect(exitCode).toBe(0)
    },
  )
})
