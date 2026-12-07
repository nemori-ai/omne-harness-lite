import { fileURLToPath } from 'node:url'

/** A Skill package this member brings with the release: its name and the directory that holds it. */
export type OfficialSkill = Readonly<{ name: string; directory: string }>

/** The guidance for the DRB tool: when to make a DRB, how to work in it and how to end it. */
export const OFFICIAL_SKILLS: readonly OfficialSkill[] = Object.freeze([
  Object.freeze({
    name: 'drb',
    directory: fileURLToPath(new URL('../skills/drb', import.meta.url)),
  }),
])
