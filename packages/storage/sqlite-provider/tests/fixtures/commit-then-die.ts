import { readFileSync } from 'node:fs'
import type {
  CombinationRegistrationV2,
  CommitRequestV2,
  SqlMaterialCatalog,
} from '@omne-harness/sql-contract'
import { createSqliteStorage } from '../../src/index.ts'

type Plan = Readonly<{
  config: unknown
  catalog: SqlMaterialCatalog
  registration: CombinationRegistrationV2
  commits: readonly CommitRequestV2[]
  /** Pass the gate after this many commits were answered. */
  gateAfter?: number
}>

const plan = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as Plan
const created = await createSqliteStorage({
  config: plan.config,
  materials: plan.catalog,
  closeLeases: { admit: () => ({}), release: () => undefined },
})
if (created.kind !== 'created') throw new Error(created.problems.join('; '))
const registered = await created.storage.registerCombination(plan.registration)
if (registered.kind !== 'registered') throw new Error(registered.kind)
for (const [index, commit] of plan.commits.entries()) {
  if (index === plan.gateAfter) {
    const gate = await created.control.sync()
    if (gate.kind !== 'synced') throw new Error(gate.kind)
  }
  const result = await created.storage.commit(commit)
  if (result.kind !== 'committed') throw new Error(result.kind)
}
process.stdout.write('committed\n', () => process.kill(process.pid, 'SIGKILL'))
