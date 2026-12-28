import type { OfficialPlugin } from '@omne-harness/plugin-official/cordis'

/** The code of the official Plugins, by name: what a process that runs one loads. Listing one is official-plugins.ts. */
export const OFFICIAL_LOADS: Readonly<Record<string, () => Promise<OfficialPlugin>>> = {
  'official-agents': async () =>
    (await import('@omne-harness/official-agents/cordis')).officialAgents,
  'deep-research': async () => (await import('@omne-harness/deep-research/cordis')).deepResearch,
  goal: async () => (await import('./goal.ts')).goal,
}
