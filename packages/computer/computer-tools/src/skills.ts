import { fileURLToPath } from 'node:url'

/** A Skill package this member brings with the release: its name, the directory that holds it, and whether a tenant may replace it. */
export type OfficialSkill = Readonly<{ name: string; directory: string; irreplaceable: boolean }>

export const OFFICIAL_SKILLS: readonly OfficialSkill[] = Object.freeze([
  Object.freeze({
    name: 'computer-use',
    directory: fileURLToPath(new URL('../skills/computer-use', import.meta.url)),
    irreplaceable: false,
  }),
])
