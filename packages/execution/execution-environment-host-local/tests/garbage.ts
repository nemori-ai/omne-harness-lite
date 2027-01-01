import v8 from 'node:v8'
import vm from 'node:vm'

v8.setFlagsFromString('--expose-gc')
const collect = vm.runInNewContext('gc') as () => void

/** Whether nothing holds what the reference names once everything nobody reaches was collected. */
export async function letGo(reference: WeakRef<object>): Promise<boolean> {
  await new Promise(resolve => setImmediate(resolve))
  collect()
  return reference.deref() === undefined
}
