import { messageCommit, openCp2, seedCp2 } from './line-through-cp2.ts'
import { ok } from './common-journal.ts'

const root = process.argv[2]
if (root === undefined) throw new Error('usage: line-through-cp2-child.ts <root>')
const world = await openCp2(root)
const { execution, open } = await seedCp2(world)
ok(await world.loopJournal().openLoop(open))
const request = await messageCommit(world, execution)
const receipt = ok(await world.loopJournal().appendLoop(request))
const line = {
  execution,
  request,
  receipt,
  published: await world.published(),
  sessionRevision: await world.sessionRevision(),
}
process.stdout.write(`CP2 ${JSON.stringify(line)}\n`)
setInterval(() => undefined, 1000)
