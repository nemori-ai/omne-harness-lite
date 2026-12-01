/** The build profile, compiled in by scripts/bundle-build.ts. */
declare const OMNE_BUILD_PROFILE: 'dev' | 'test' | 'release'

/** Set by the main process of dev and test builds, for launchers that cannot read its output. */
declare var desktopBuildProfile: 'dev' | 'test' | undefined

/** Set by the main process of dev and test builds: the menu bar item as a person sees it, the rows it ticks, and a
 click on one row. */
declare var desktopTray:
  | Readonly<{
      title(): string
      labels(): readonly string[]
      checked(): readonly string[]
      click(label: string): void
    }>
  | undefined
