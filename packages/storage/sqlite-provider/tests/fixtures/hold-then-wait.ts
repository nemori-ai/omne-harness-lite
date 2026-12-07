import { closeSync, openSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { CombinationRegistrationV2, SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { createSqliteStorage } from '../../src/index.ts'

type Plan = Readonly<{
  config: unknown
  catalog: SqlMaterialCatalog
  registration: CombinationRegistrationV2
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
process.stdout.write('held\n')
// Each line names a file this process opens and closes beside the provider, then says so.
for await (const path of createInterface({ input: process.stdin })) {
  closeSync(openSync(path, 'r'))
  process.stdout.write('strayed\n')
}
