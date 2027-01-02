// @module-tag slow
// 「命令在哪里跑」的三档，在发行树上各跑一遍。真的起沙箱，只在 macOS 上跑。
import { describe, expect, it } from 'vitest'
import { inWorkspace } from '../../self-extension/support.ts'
import { cliOk } from '../../support/planned-model.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'

const shell = (command: string, params: object) => ({
  tool: 'Shell',
  arguments: { command, ...(command === 'info' ? {} : { intent: 'test call' }), params },
})
const say = (words: string, outside?: string) =>
  shell('execute', { script: `echo ${words}`, ...(outside && { outside }) })
const place = (tree: ReleaseTree, level: string) =>
  cliOk(
    tree,
    ['setting', 'set', '--independent', 'execution/command-places', 'level', '--value'].concat(
      JSON.stringify(level),
    ),
  )

describe('where a person lets commands run', { skip: process.platform !== 'darwin' }, () => {
  it(
    'is the sandbox by itself, never the computer, or the computer alone',
    { timeout: 300_000 },
    () =>
      inWorkspace(
        async (ask, tree, _project, session) => {
          const listed = await cliOk(tree, ['setting', 'list', '--independent'])
          expect(JSON.stringify(listed.body)).toContain('这台电脑有沙箱')
          expect(await ask([shell('info', {})])).toContain('runs_in=sandbox')
          expect(await ask([say('by-itself')])).toMatch(/^by-itself$/mu)
          // What npm and its like do first, in a deployment where none of them ever ran.
          const kept = 'mkdir -p "$npm_config_cache/a" && echo cache-made'
          expect(await ask([shell('execute', { script: kept })])).toMatch(/^cache-made$/mu)

          await place(tree, 'never-host')
          expect(await ask([say('kept-in')])).toMatch(/^kept-in$/mu)
          expect(await ask([say('let-out', 'host')])).not.toMatch(/^let-out$/mu)

          await place(tree, 'host')
          const waiting = ask([say('on-the-computer')])
          const card = await pendingCard(tree, session, 'the command on the computer')
          expect(card.question).toMatchObject({ gateTitle: '在宿主机上执行' })
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-host')
          expect(await waiting).toMatch(/^on-the-computer$/mu)
          expect(await ask([shell('info', {})])).toContain('runs_in=the computer itself')
        },
        { permission: 'auto_permission' },
      ),
  )
})
