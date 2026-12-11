import type { AssetsLocal } from '@omne-harness/assets-local'

type Opened = Pick<AssetsLocal, 'syncHeld' | 'domainRevision'>

/** At another process's commit in a tenant: its holdings read again, its listeners told only if its asset facts
 *  moved since last told, or if there is nothing here to compare (assembly-profiles: 租户的视图). */
export function remoteFollower(ports: {
  openedOf(tenant: string): Promise<readonly Opened[]>
  changed(tenant: string): void
}): (tenant: string) => Promise<void> {
  const told = new WeakMap<Opened, number>()
  const moved = async (assets: Opened): Promise<boolean> => {
    const read = await assets.domainRevision().catch(() => undefined)
    if (read?.kind !== 'domain') return true
    if (told.get(assets) === read.revision) return false
    told.set(assets, read.revision)
    return true
  }
  return async tenant => {
    const opened = await ports.openedOf(tenant).catch(() => [])
    let changed = opened.length === 0
    for (const assets of opened) {
      await assets.syncHeld().catch(() => 'missed')
      if (await moved(assets)) changed = true
    }
    if (changed) ports.changed(tenant)
  }
}
