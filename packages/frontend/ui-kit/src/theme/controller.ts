export type ThemeChoice = 'light' | 'dark' | 'system'

export type ResolvedTheme = 'light' | 'dark'

export interface ColorSchemeQuery {
  readonly matches: boolean
  addEventListener(type: 'change', listener: () => void): void
  removeEventListener(type: 'change', listener: () => void): void
}

export interface ThemeRoot {
  readonly dataset: { theme?: string; themePreference?: string }
  readonly classList: { add(token: string): void; remove(token: string): void }
}

export const THEME_SWITCHING_CLASS = 'theme-switching'

export const COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)'

type Frozen = ThemeRoot['classList']

const holds = new WeakMap<Frozen, number>()

const nextFrame = (callback: () => void): void => void requestAnimationFrame(callback)

export function freezeTransitions(root: Pick<ThemeRoot, 'classList'>, frame = nextFrame): void {
  const { classList } = root
  const hold = (holds.get(classList) ?? 0) + 1
  holds.set(classList, hold)
  classList.add(THEME_SWITCHING_CLASS)
  frame(() =>
    frame(() => {
      if (holds.get(classList) === hold) thawTransitions(root)
    }),
  )
}

function thawTransitions({ classList }: Pick<ThemeRoot, 'classList'>): void {
  holds.delete(classList)
  classList.remove(THEME_SWITCHING_CLASS)
}

export function resolveTheme(preference: ThemeChoice, systemPrefersDark: boolean): ResolvedTheme {
  if (preference !== 'system') return preference
  return systemPrefersDark ? 'dark' : 'light'
}

export interface ThemeControllerInput {
  readonly read: () => ThemeChoice
  readonly write: (choice: ThemeChoice) => void
  readonly system: ColorSchemeQuery | undefined
  readonly root?: ThemeRoot
  readonly frame?: (callback: () => void) => void
}

export interface ThemeController {
  start(): ResolvedTheme
  select(choice: ThemeChoice): ResolvedTheme
  adopt(choice: ThemeChoice): ResolvedTheme
  dispose(): void
}

class PageThemeController implements ThemeController {
  private readonly input: ThemeControllerInput
  private readonly root: ThemeRoot
  private readonly frame: (callback: () => void) => void
  private readonly onSystemChange = (): void => void this.paint()
  private preference: ThemeChoice = 'system'
  private following = false

  public constructor(input: ThemeControllerInput) {
    this.input = input
    this.root = input.root ?? document.documentElement
    this.frame = input.frame ?? nextFrame
  }

  public start(): ResolvedTheme {
    return this.apply(this.input.read())
  }

  public select(choice: ThemeChoice): ResolvedTheme {
    this.input.write(choice)
    return this.apply(choice)
  }

  public adopt(choice: ThemeChoice): ResolvedTheme {
    return this.apply(choice)
  }

  public dispose(): void {
    this.follow(false)
    thawTransitions(this.root)
  }

  private apply(preference: ThemeChoice): ResolvedTheme {
    this.preference = preference
    this.follow(preference === 'system')
    return this.paint()
  }

  private paint(): ResolvedTheme {
    const resolved = resolveTheme(this.preference, this.input.system?.matches ?? true)
    if (this.root.dataset.theme !== resolved) freezeTransitions(this.root, this.frame)
    this.root.dataset.theme = resolved
    this.root.dataset.themePreference = this.preference
    return resolved
  }

  private follow(wanted: boolean): void {
    const query = this.input.system
    if (query === undefined || wanted === this.following) return
    if (wanted) query.addEventListener('change', this.onSystemChange)
    else query.removeEventListener('change', this.onSystemChange)
    this.following = wanted
  }
}

export function createThemeController(input: ThemeControllerInput): ThemeController {
  return new PageThemeController(input)
}

export function colorSchemeQuery(): ColorSchemeQuery | undefined {
  return typeof window.matchMedia === 'function' ? window.matchMedia(COLOR_SCHEME_QUERY) : undefined
}
