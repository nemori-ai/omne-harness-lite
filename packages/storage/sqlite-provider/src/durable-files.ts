import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DurableFiles, DurableProbe } from '@omne-harness/sql-contract'

/** Publishes by one rename from a same-directory draft: a reader sees the old file or the whole new one. */
async function write(path: string, produce: Parameters<DurableFiles['write']>[1]) {
  const draft = join(dirname(path), `${randomUUID()}.draft`)
  const file = await open(draft, 'wx')
  try {
    await produce(file)
    await file.sync()
  } finally {
    await file.close()
  }
  await rename(draft, path)
}

async function directory(path: string) {
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export const localDurableFiles: DurableFiles = Object.freeze({ write, directory })

/** What one sync costs: the middle of five, so one slow or one cached sync does not set the price. */
export async function medianSyncMs(
  sync: () => Promise<void>,
  now: () => number = () =>
    /* wall-clock: operation-timing -- Price one sync so the startup report can quote it. */ performance.now(),
): Promise<number> {
  const samples: number[] = []
  for (let index = 0; index < 5; index += 1) {
    const started = now()
    await sync()
    samples.push(now() - started)
  }
  return samples.sort((a, b) => a - b)[2] ?? 0
}

const timeSyncs = async (path: string): Promise<readonly [number, number]> => {
  const file = await open(path, 'w+')
  try {
    await file.writeFile('probe')
    return [await medianSyncMs(() => file.datasync()), await medianSyncMs(() => file.sync())]
  } finally {
    await file.close()
  }
}

/** Records what the file system under `home` answers, so a startup can say how durable it really is. */
export async function probeDurableFiles(home: string): Promise<DurableProbe> {
  const a = join(home, `probe-a-${String(process.pid)}`)
  const b = join(home, `probe-b-${String(process.pid)}`)
  const [datasyncMs, fsyncMs] = await timeSyncs(a)
  await localDurableFiles.write(b, draft => draft.writeFile('second'))
  await rename(b, a)
  const renameOverExisting = await open(a, 'r').then(async file => {
    try {
      return (await file.readFile('utf8')) === 'second'
    } finally {
      await file.close()
    }
  })
  const directorySync = await directory(home).then(
    () => 'ok' as const,
    (error: unknown) => String((error as { code?: unknown }).code),
  )
  await rm(a, { force: true })
  return { datasyncMs, fsyncMs, renameOverExisting, directorySync }
}
