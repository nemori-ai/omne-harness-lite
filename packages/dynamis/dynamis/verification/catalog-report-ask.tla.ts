import { empty, install, type Entry, type Registry, type Scope } from '../src/registry.ts'
import { ask, declare, report, type Contract } from '../src/catalog.ts'

const POINT = 'demo.point'
const contract: Contract = {
  name: POINT,
  title: 'Demo point',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'key',
  gives: 'nothing',
  item: { kind: 'data', fields: { value: 'string' }, shape: { kind: 'object' } },
  trial: 'try it',
  example: '{}',
  resolve: 'conflict',
  binding: 'run',
  onError: 'fail',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary: 'demo',
}

const init = install(empty, { fiber: 'host', generation: 1 }, [declare(contract)])
if (init.kind !== 'installed') throw new Error('init failed')

let reg: Registry = init.registry

type Fiber = 'f1' | 'f2'
type ScopeKind = 'root' | 'tenant'
type Digest = 'd1' | 'd2'

const scopeOf = (s: ScopeKind): Scope => (s === 'root' ? [] : ['t1'])

export const doInstall = (fiber: Fiber, s: ScopeKind, digest: Digest) => {
  const entry: Entry = {
    point: POINT,
    key: 'k1',
    id: '',
    scope: scopeOf(s),
    rank: 0,
    digest,
    item: { value: digest },
  }
  const res = install(reg, { fiber, generation: 1 }, [entry])
  if (res.kind === 'installed') reg = res.registry
}

export const invReportEffectiveMatchesAsk = () => {
  for (const inst of reg.serving) {
    if (inst.fiber === 'host') continue
    for (const eff of report(reg, inst)) {
      if (eff.state === 'effective') {
        const ans = ask(reg, eff.entry.point, eff.entry.key, eff.entry.scope)
        if (ans.kind !== 'one') return false
      }
    }
  }
  return true
}
