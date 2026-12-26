// @module-tag slow
// Starts the release tree: an agent changes files that something else changes too, by calls of its own and by a program.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { command, direct, files, plannedModel, planner } from '../../support/planned-model.ts'
import { historyOf, onReleaseTree, toolResults } from '../../support/release-tree.ts'
import { registered, sessionIn } from '../../support/workspace-guidance.ts'

const PROGRAM = `
await Files.read({ path: "note.md" })
await Files.write({ path: "note.md", text: "by the program\\n", mode: "replace" })
try {
  await Files.write({ path: "other.md", text: "lost\\n", mode: "replace" })
  return "written"
} catch (error) {
  return error.message
}`

it(
  'a session writes over a file only as it last saw it, whether a call or a program does',
  { tags: ['slow'], timeout: 360_000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'files-seen-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    writeFileSync(join(root, 'cart.ts'), 'a\nb\nc\n')
    writeFileSync(join(root, 'note.md'), 'note\n')
    writeFileSync(join(root, 'other.md'), 'of a person\n')
    const write = (text: string) => files('write', { path: 'cart.ts', text, mode: 'replace' })
    const elsewhere = `printf 'a\\nof another\\nc\\nd\\n' > cart.ts`
    const steps = [
      files('read', { path: 'cart.ts' }),
      write('a\nb\nc\nd\n'),
      command('Shell', 'execute', { script: elsewhere }, 'change it by another way'),
      write('all mine\n'),
      write('all mine\n'),
      direct('Code', { command: 'execute', intent: 'read and write', code: PROGRAM }),
    ]
    await onReleaseTree({ script: plannedModel, permission: 'bypass-permissions' }, async tree => {
      const session = await sessionIn(tree, await registered(tree, root))
      await planner(tree)(session, ...steps.map(step => [step]))
      const [read, first, , refused, again, program] = toolResults(await historyOf(tree, session))
      expect(read).toContain('a\nb\nc\n')
      expect(first).toContain('write_effect=')
      expect(refused).toContain('changed after this session last read or wrote it')
      expect(refused).toContain('What changed, each line after its number:\n2\tof another\n')
      expect(again).toContain('write_effect=')
      expect(program).toContain('there is no record here that this session has read')
      expect(program).toContain('of a person')
      const held = (path: string) => readFileSync(join(root, path), 'utf8')
      expect(held('cart.ts')).toBe('all mine\n')
      expect(held('note.md')).toBe('by the program\n')
      expect(held('other.md')).toBe('of a person\n')
    })
  },
)
