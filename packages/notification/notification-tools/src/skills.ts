import { fileURLToPath } from 'node:url'

/** A Skill package this member brings with the release: its name and the directory that holds it. */
export type OfficialSkill = Readonly<{ name: string; directory: string }>

/** The guidance for connecting the events of an outside system as a source, and subscribing to them. */
export const OFFICIAL_SKILLS: readonly OfficialSkill[] = Object.freeze([
  Object.freeze({
    name: 'connect-source',
    directory: fileURLToPath(new URL('../skills/connect-source', import.meta.url)),
  }),
])
