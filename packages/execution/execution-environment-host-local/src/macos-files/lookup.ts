import { lookupResult, type FileLookup } from '../host-file-lookup.ts'
import { fail, ok } from '../host-paths.ts'
import { createMacosPaths, createMacosRootIdentity } from './paths.ts'
import { invoke } from './transport.ts'

export function macosLookup(root: string, expected?: string): FileLookup {
  const identity = createMacosRootIdentity(root, expected)
  const locate = createMacosPaths(() => identity)
  return async path => {
    const endpoint = await locate(path)
    if (!endpoint.ok) return endpoint
    const result = await invoke({
      ...endpoint.value,
      operation: 'lookup',
      rooted: true,
      named: '',
      path,
    })
    if (typeof result === 'string') return result === 'notFound' ? ok(null) : fail(result)
    return lookupResult(result)
  }
}
