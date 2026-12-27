import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Each axis the engine settles is one component: the judgements of the axis are written in its file and nowhere else.
// A second copy is how the paths of one axis drift apart (a cancel deciding a call's fate unlike the normal step did).
const ENGINE = join(import.meta.dirname, '../src/engine')

const AXES: readonly Readonly<{ axis: string; mark: string; owners: readonly string[] }>[] = [
  { axis: 'the life of a call', mark: 'askTool(', owners: ['call-life.ts'] },
  { axis: 'the life of a call', mark: 'tools.invoke(', owners: ['call-life.ts'] },
  { axis: 'the life of a call', mark: "association === 'intent'", owners: ['call-life.ts'] },
  { axis: 'the life of a call', mark: "association !== 'intent'", owners: ['call-life.ts'] },
  { axis: 'the life of a call', mark: 'contactMainCall(', owners: ['model-steps.ts'] },
  { axis: 'the stance of an execution', mark: 'this.stopped === null', owners: ['drive.ts'] },
  { axis: 'a pass at a point', mark: 'requested.has(', owners: ['pass-run.ts'] },
  { axis: 'a pass at a point', mark: 'requested.add(', owners: ['pass-run.ts'] },
  { axis: 'the end of an execution', mark: "kind: 'finished'", owners: ['end-steps.ts'] },
  { axis: 'the end of an execution', mark: "why: 'cancel'", owners: ['end-steps.ts'] },
  {
    axis: 'the end of an execution',
    mark: "loopObligations(view).some(owed => owed.kind !== 'card'",
    owners: ['end-steps.ts'],
  },
  { axis: 'the end of an execution', mark: 'batch.ordered.length > 0', owners: ['end-steps.ts'] },
  {
    axis: 'the request of an allowed action',
    mark: 'request.arguments.effective ===',
    owners: ['admission-steps.ts'],
  },
  { axis: 'the slot of a runtime', mark: 'drainingRefusal(', owners: ['slot.ts'] },
  { axis: 'the slot of a runtime', mark: '.handExecutionOver(', owners: ['slot.ts'] },
  { axis: 'the release of an urgent input', mark: 'releaseCommand(', owners: ['control-steps.ts'] },
]

const sources = readdirSync(ENGINE)
  .filter(name => name.endsWith('.ts'))
  .map(name => ({ name, text: readFileSync(join(ENGINE, name), 'utf8') }))

describe('the axes of the engine', () => {
  it.each(AXES)('$axis: `$mark` is judged in $owners only', ({ mark, owners }) => {
    const found = sources.filter(source => source.text.includes(mark)).map(source => source.name)
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter(name => !owners.includes(name))).toEqual([])
  })
})
