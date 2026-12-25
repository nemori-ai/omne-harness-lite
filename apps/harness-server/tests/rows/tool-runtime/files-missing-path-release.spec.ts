// @module-tag slow
// Starts the release tree: the file tool on a path that is not there answers that it is not there, never unavailable.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cliOk, files, plan, plannedModel } from '../../support/planned-model.ts'
import { history, onReleaseTree, pollUntil, toolResults } from '../../support/release-tree.ts'

const bypass = { script: plannedModel, permission: 'bypass-permissions' }
// The size of the script the model wrote in the field: about 11.6 KB of UTF-8 with Chinese comments.
const SCRIPT = `// 配乐合成器\n${'const SR = 48000; // 采样率\n'.repeat(400)}`

describe('the file tool on a path that is not there', () => {
  it(
    'answers notFound for a write below a missing directory and unresolved for a list of it; below a directory that is there, or with parents, the same write is done',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'files-missing-')))
      const project = join(base, 'film')
      mkdirSync(join(project, 'here'), { recursive: true })
      try {
        await onReleaseTree(bypass, async tree => {
          const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project]))
            .body
          const at = ['--workspace', String(workspace), '--instance', String(instance)]
          const created = await cliOk(tree, ['create-session', '--definition', 'coding', ...at])
          const session = String(created.body['session'])
          // One step, each call on a path of its own: the field call (mode create by default, no parents, the
          // directory not made), a list of that directory and of the directory of the call, and two writes that
          // differ from the field call only in that the directory is there or is made.
          const calls = [
            files('write', { path: 'score/synth.mjs', text: SCRIPT }),
            files('list', { path: 'score' }),
            files('list', { path: '.' }),
            files('write', { path: 'here/synth.mjs', text: SCRIPT }),
            files('write', { path: 'deep/score/synth.mjs', text: SCRIPT, parents: true }),
          ]
          await cliOk(tree, ['send-input', '--session', session, '--text', plan(calls)])
          const results = toolResults(
            await pollUntil(
              'a result for each call',
              () => history(tree.port, tree.home, session),
              entries => toolResults(entries).length >= calls.length,
            ),
          )
          const done = results.filter(result => result.startsWith('done request='))
          const refused = results.filter(result => !result.startsWith('done request=')).sort()
          const score = join(project, 'score')
          expect(refused).toEqual([
            `Files list did not run: there is nothing at "score" (${score}). Sending it again will not help. Instead: list its folder with Files list, or look for the name with Files find.\nThe tool reported that this call failed; the text above says why.`,
            `Files write did not run: the folder that holds "score/synth.mjs" (${join(score, 'synth.mjs')}) does not exist. Sending it again will not help. Instead: send it with parents=true, which makes the folder first.\nThe tool reported that this call failed; the text above says why.`,
          ])
          expect(done).toHaveLength(3)
          for (const path of ['here/synth.mjs', 'deep/score/synth.mjs']) {
            expect(done.some(result => result.includes(`path=${JSON.stringify(path)}`))).toBe(true)
            expect(readFileSync(join(project, path), 'utf8')).toBe(SCRIPT)
          }
          expect(existsSync(join(project, 'score'))).toBe(false)
        })
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
  )
})
