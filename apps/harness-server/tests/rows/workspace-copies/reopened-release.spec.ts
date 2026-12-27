// @module-tag slow
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, plan, plannedModel } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { dispatcherIn, newBase, registered, report, shopIn, textAt, write } from './lines.ts'

it('a session goes on after its copy closed by itself: it is there again before the first thing it does, and what it writes lands', async () => {
  const root = shopIn(newBase(), { 'a.txt': 'a\n' })
  await onReleaseTree({ script: plannedModel, permission: 'bypass-permissions' }, async tree => {
    const shop = await registered(tree, root)
    const { begun, ended } = await dispatcherIn(tree, shop)
    const client = savedClients(tree.port, tree.home).workspace
    const at = { tenant: tenantOf(savedTenant(tree.home)), workspace: shop.workspace } as never
    const lineOf = async (name: string, path: string) => {
      const line = await begun(name, [[write(path, `${name}\n`)], [report(`${name} is done`)]])
      await ended(line.id)
      return line
    }
    const one = await lineOf('one', 'one.txt')
    const roundsOver = async () =>
      (await historyOf(tree, one.session)).filter(({ kind }) => kind === 'run.terminal').length
    await pollUntil('the end of its round', roundsOver, count => count > 0)
    // The next one that is begun has those closed that are done with.
    await lineOf('two', 'two.txt')
    const stageOf = async () => {
      const { body } = (await client['list-copies'](at)) as unknown as {
        body: { copies: readonly { name?: string; stage: { kind: string } }[] }
      }
      return body.copies.find(({ name }) => name === 'one')?.stage.kind
    }
    await pollUntil('one is closed', stageOf, kind => kind === 'closed')
    const before = await roundsOver()
    const next = plan([write('again.txt', 'again\n')])
    await cliOk(tree, ['send-input', '--session', one.session, '--text', next])
    await pollUntil('the end of the next round', roundsOver, count => count > before)
    expect(textAt(root, 'again.txt')).toBe('again\n')
  })
}, 560_000)
