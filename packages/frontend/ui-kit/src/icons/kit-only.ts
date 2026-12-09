import { STEP_GLYPHS } from './glyph-set-steps.ts'
import { defineIcon, type Icon } from './glyph.ts'
import { GLYPHS } from './glyphs.ts'

export const DisclosureIcon = defineIcon('disclosure', GLYPHS.disclosure)
export const UnknownIcon = defineIcon('unknown', GLYPHS.unknown)
export const FullscreenIcon = defineIcon('fullscreen', GLYPHS.fullscreen)
export const FitIcon = defineIcon('fit', GLYPHS.fit)
export const EnlargeIcon = defineIcon('enlarge', GLYPHS.enlarge)
export const ReduceIcon = defineIcon('reduce', GLYPHS.reduce)
export const WrapIcon = defineIcon('wrap', GLYPHS.wrap)
export const STEP_ICONS: Readonly<Record<string, Icon>> = Object.fromEntries(
  Object.entries(STEP_GLYPHS).map(([name, glyph]) => [name, defineIcon(name, glyph)]),
)
