import type { FileSource } from '@omne-harness/file-view-contract'
import { previewLink, type MissingTarget, type WebTarget } from './file-preview.ts'
import type { PreviewFile, PreviewSurface } from './preview-files.ts'

export type PreviewTarget =
  | Readonly<{ kind: 'file'; file: PreviewFile }>
  | Readonly<{ kind: 'surface'; surface: PreviewSurface }>
  | WebTarget
  | MissingTarget

/** `key` stays the tab's own, whatever it comes to show. */
export type PreviewTab = Readonly<{ key: string; target: PreviewTarget; from: string | null }>
export type PreviewTabs = Readonly<{ tabs: readonly PreviewTab[]; active: string | null }>
export const EMPTY_PREVIEWS: PreviewTabs = { tabs: [], active: null }

export function previewKey(target: PreviewTarget): string {
  switch (target.kind) {
    case 'web':
      return JSON.stringify(['web', target.url])
    case 'missing':
      return JSON.stringify(['missing', target.label])
    case 'surface':
      return JSON.stringify(['surface', target.surface.identity])
    case 'file':
      return JSON.stringify(['file', target.file.source.identity])
  }
}

/** A tab whose file moved shows that one; a page that was navigated is still the tab of the link that opened it. */
const shows = (tab: PreviewTab, shown: string): boolean =>
  previewKey(tab.target) === shown || (tab.target.kind !== 'file' && tab.key === shown)

export function openPreview(
  state: PreviewTabs,
  target: PreviewTarget,
  from: string | null = null,
): PreviewTabs {
  const shown = previewKey(target)
  const existing = state.tabs.find(tab => shows(tab, shown))
  if (existing)
    return {
      tabs: state.tabs.map(tab =>
        tab === existing && target.kind === 'missing' ? { ...tab, target } : tab,
      ),
      active: existing.key,
    }
  const key = freeKey(state, shown)
  return { tabs: [...state.tabs, { key, target, from }], active: key }
}

/** A tab that moved on to something else may still go by this name. */
function freeKey({ tabs }: PreviewTabs, shown: string): string {
  const taken = new Set(tabs.map(tab => tab.key))
  let key = shown
  for (let count = 2; taken.has(key); count += 1) key = `${shown}#${String(count)}`
  return key
}

/** The file of a tab is at another source from now on. It is open once: a tab it had there gives way to this one. */
export function movePreview(state: PreviewTabs, key: string, source: FileSource): PreviewTabs {
  const moved = state.tabs.find(tab => tab.key === key)
  if (moved?.target.kind !== 'file') return state
  const target: PreviewTarget = { kind: 'file', file: { ...moved.target.file, source } }
  const shown = previewKey(target)
  const other = state.tabs.find(tab => tab !== moved && previewKey(tab.target) === shown)
  return {
    tabs: state.tabs.flatMap(tab =>
      tab === other ? [] : [tab === moved ? { ...tab, target } : tab],
    ),
    active: other !== undefined && state.active === other.key ? key : state.active,
  }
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

export function previewTitle({ target }: PreviewTab): string {
  switch (target.kind) {
    case 'file':
      return target.file.source.facts().name
    case 'surface':
      return target.surface.title
    case 'missing':
      return target.label
    case 'web':
      return new URL(target.url).hostname
  }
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
  const shown = previewKey(target)
  const other = state.tabs.find(tab => tab.key !== waiting && shows(tab, shown))
  const key = other?.key ?? freeKey(state, shown)
  const active = state.active === waiting ? key : state.active
  if (other !== undefined) return { tabs: state.tabs.filter(tab => tab.key !== waiting), active }
  return {
    tabs: state.tabs.map(tab => (tab.key === waiting ? { ...tab, key, target } : tab)),
    active,
  }
}
