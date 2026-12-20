import type { EntryObjectModule } from '../types.ts'

export async function loadStorageEntryObjects(): Promise<readonly EntryObjectModule[]> {
  const [{ storageHost, storageSync }, { cursorSigning }] = await Promise.all([
    import('./storage-host.ts'),
    import('./cursor-signing.ts'),
  ])
  return [storageHost, storageSync, cursorSigning]
}

export async function loadReleaseEntryObjects(): Promise<readonly EntryObjectModule[]> {
  const { entryObjects } = await import('./index.ts')
  return entryObjects
}
