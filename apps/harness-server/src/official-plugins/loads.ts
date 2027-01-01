import type { OfficialPlugin } from '@omne-harness/plugin-official/cordis'

/** The code of the official Plugins, by name: what a process that runs one loads. Listing one is official-plugins.ts. */
export const OFFICIAL_LOADS: Readonly<Record<string, () => Promise<OfficialPlugin>>> = {
  'general-purpose': async () =>
    (await import('@omne-harness/general-purpose-plugin/cordis')).generalPurpose,
  coding: async () => (await import('@omne-harness/coding-plugin/cordis')).coding,
  'deep-research': async () => (await import('./deep-research.ts')).deepResearch,
  'office-files': async () =>
    (await import('@omne-harness/office-files-plugin/cordis')).officeFiles,
  work: async () => (await import('@omne-harness/work-plugin/cordis')).work,
  goal: async () => (await import('./goal.ts')).goal,
  guardian: async () => (await import('./guardian.ts')).guardian,
  im: async () => (await import('./im.ts')).im,
  'long-run': async () => (await import('./long-run.ts')).longRun,
}
