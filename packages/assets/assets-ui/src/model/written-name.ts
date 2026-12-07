import type { LocalFile } from './assets-driver.ts'

/** The file a category's `nameAt` (`<file>#<JSON Pointer>`) names. */
export const nameFileOf = (nameAt: string): string => nameAt.split('#')[0] ?? nameAt

const step = (segment: string): string => segment.replaceAll('~1', '/').replaceAll('~0', '~')

/** The name a picked directory writes for itself at `nameAt`, when that file is there, is JSON and has text there. */
export function writtenName(files: readonly LocalFile[], nameAt: string): string | undefined {
  const [path = '', pointer = ''] = nameAt.split('#')
  const file = files.find(found => found.path === path)
  if (file === undefined) return undefined
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes))
  } catch {
    return undefined
  }
  for (const segment of pointer.split('/').slice(1).map(step)) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, segment))
      return undefined
    value = (value as Record<string, unknown>)[segment]
  }
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}
