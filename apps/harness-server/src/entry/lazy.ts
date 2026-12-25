import type { EntryObjectModule } from '../types.ts'

export async function loadStorageEntryObjects(): Promise<readonly EntryObjectModule[]> {
  const [{ storageHostModule, storageSync }, { builtStorageCatalog }, { cursorSigning }] =
    await Promise.all([
      import('./storage-host.ts'),
      import('../rows/storage/material-file.ts'),
      import('./cursor-signing.ts'),
    ])
  return [storageHostModule({ catalog: builtStorageCatalog }), storageSync, cursorSigning]
}

export async function loadReleaseEntryObjects(): Promise<readonly EntryObjectModule[]> {
  const { entryObjects } = await import('./index.ts')
  return entryObjects
}
