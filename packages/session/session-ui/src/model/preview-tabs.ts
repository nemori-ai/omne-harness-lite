import type { PreviewTarget } from './file-preview.ts'
import { previewLink } from './file-preview.ts'
import { isRecord } from './plain.ts'

export type PreviewTab = Readonly<{ key: string; target: PreviewTarget; from: string | null }>
export type PreviewTabs = Readonly<{ tabs: readonly PreviewTab[]; active: string | null }>
export const EMPTY_PREVIEWS: PreviewTabs = { tabs: [], active: null }

export function previewKey(target: PreviewTarget): string {
  if (target.kind === 'web') return JSON.stringify(['web', target.url])
  if (target.kind === 'missing') return JSON.stringify(['missing', target.label])
  const content = target.file.source.content
  const ref = isRecord(content) ? content['ref'] : null
  return JSON.stringify([
    'file',
    isRecord(ref) ? ref['storage'] : null,
    isRecord(ref) ? ref['key'] : null,
    target.file.digest,
  ])
}

export function openPreview(
  state: PreviewTabs,
  target: PreviewTarget,
  from: string | null = null,
): PreviewTabs {
  const key = previewKey(target)
  const existing = state.tabs.find(
    tab =>
      tab.key === key ||
      (target.kind === 'web' && tab.target.kind === 'web' && target.url === tab.target.url),
  )
  if (existing)
    return {
      tabs: state.tabs.map(tab =>
        tab === existing && target.kind === 'missing' ? { ...tab, target } : tab,
      ),
      active: existing.key,
    }
  return { tabs: [...state.tabs, { key, target, from }], active: key }
}

export function closePreview(state: PreviewTabs, key: string): PreviewTabs {
  const index = state.tabs.findIndex(tab => tab.key === key)
  if (index === -1) return state
  const tabs = state.tabs.filter(tab => tab.key !== key)
  return {
    tabs,
    active:
      state.active === key ? (tabs[Math.min(index, tabs.length - 1)]?.key ?? null) : state.active,
  }
}

export function previewTitle(tab: PreviewTab): string {
  return tab.target.kind === 'file'
    ? tab.target.file.name
    : tab.target.kind === 'missing'
      ? tab.target.label
      : new URL(tab.target.url).hostname
}

export function navigatePreview(state: PreviewTabs, key: string, url: string): PreviewTabs {
  const target = previewLink(url, [])
  if (
    target?.kind !== 'web' ||
    !state.tabs.some(
      tab => tab.key === key && tab.target.kind === 'web' && tab.target.url !== target.url,
    )
  )
    return state
  return {
    ...state,
    tabs: state.tabs.map(tab =>
      tab.key === key && tab.target.kind === 'web' ? { ...tab, target } : tab,
    ),
  }
}

/** What a tab that was waiting to learn its file turns out to be. A tab the person closed meanwhile stays closed;
 * a file that already has a tab takes the place of the waiting one. */
export function settlePreview(
  state: PreviewTabs,
  waiting: string,
  target: PreviewTarget,
): PreviewTabs {
  if (!state.tabs.some(tab => tab.key === waiting)) return state
  const key = previewKey(target)
  const active = state.active === waiting ? key : state.active
  if (key !== waiting && state.tabs.some(tab => tab.key === key))
    return { tabs: state.tabs.filter(tab => tab.key !== waiting), active }
  return {
    tabs: state.tabs.map(tab => (tab.key === waiting ? { ...tab, key, target } : tab)),
    active,
  }
}
