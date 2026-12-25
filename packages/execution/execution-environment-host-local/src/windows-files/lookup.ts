import { lookupResult, type FileLookup } from '../host-file-lookup.ts'
import { fail, ok } from '../host-paths.ts'
import { windowsSegmentsBelow } from '../root-segments.ts'
import { createWindowsRootIdentity } from './facility.ts'
import { getWindowsFilesHelper } from './helper.ts'

export function windowsLookup(root: string, expected?: string): FileLookup {
  const rootIdentity = createWindowsRootIdentity(root, expected)
  return async path => {
    const segments = await windowsSegmentsBelow(root, path)
    if (!segments || segments.length === 0) return fail('notAuthorized')
    const expectedRoot = await rootIdentity()
    if (!expectedRoot) return fail('unavailable')
    const result = await getWindowsFilesHelper().request({
      root,
      expectedRoot,
      segments,
      rooted: true,
      operation: 'lookup',
      directory: false,
      follow: false,
    })
    if (typeof result === 'string') return result === 'notFound' ? ok(null) : fail(result)
    return lookupResult(result)
  }
}
