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

export function openPreview(state: PreviewTabs, target: PreviewTarget): PreviewTabs {
  const key = previewKey(target)
  const existing = state.tabs.find(
    tab =>
      tab.key === key ||
      (target.kind === 'web' && tab.target.kind === 'web' && target.url === tab.target.url),
  )
  if (existing) return { ...state, active: existing.key }
  const origin = state.tabs.find(tab => tab.key === state.active)
  const from = origin?.target.kind === 'file' ? origin.key : (origin?.from ?? null)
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
