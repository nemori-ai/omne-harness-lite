import type {
  BuiltinExtension,
  BuiltinExtensions,
  BuiltinLookup,
} from '@omne-harness/loop-extension-contract'

export interface HeldBuiltinExtensions extends BuiltinExtensions {
  /** Returns what withdraws this registration and no other. */
  register(name: string, invoke: BuiltinExtension): () => void
}

/** The builtin implementations held in memory, for a use without the registry: every tenant sees them all, and a name with two has none. */
export function createBuiltinExtensions(): HeldBuiltinExtensions {
  let held: readonly Readonly<{ name: string; invoke: BuiltinExtension }>[] = []
  return {
    register(name, invoke) {
      const mine = { name, invoke }
      held = [...held, mine]
      return () => {
        held = held.filter(each => each !== mine)
      }
    },
    lookup(name): BuiltinLookup {
      const found = new Set(held.filter(each => each.name === name).map(each => each.invoke))
      const [invoke] = found
      if (invoke === undefined) return { kind: 'absent' }
      return found.size === 1 ? { kind: 'registered', invoke } : { kind: 'conflict' }
    },
  }
}
