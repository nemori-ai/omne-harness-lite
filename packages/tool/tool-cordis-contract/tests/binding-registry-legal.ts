import {
  memoryToolBindingRegistryFixture,
  type ToolBindingRegistryFixture,
} from '@omne-harness/tool-cordis-contract/testing'

type Fixture = ToolBindingRegistryFixture<string>

export const memory = (): Fixture => memoryToolBindingRegistryFixture()

export function withoutFibers(): Fixture {
  const { asFiber: _asFiber, endFiber: _endFiber, ...bare } = memoryToolBindingRegistryFixture()
  return bare
}

export const WITHOUT_FIBER_CASES: Readonly<Record<string, string>> = {
  'the same fiber registering the same key with the same digest is recognised': 'asFiber',

  'another digest from the same fiber is a conflict; another fiber is held too, and a key of two digests is bound to neither until one is released':
    'asFiber',
  'a successor registers once the original released, with a new token and a later ordinal':
    'asFiber',
  'a late release of the original removes nothing and leaves the successor': 'asFiber',

  'two fibers registering one key with one digest are both held, and the key is bound once':
    'asFiber',
  'the end of a fiber withdraws its contribution once': 'endFiber',
}
