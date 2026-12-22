import { fileURLToPath } from 'node:url'

/** A Skill package this member brings with the release: its name, the directory that holds it, and whether a tenant may replace it. */
export type OfficialSkill = Readonly<{ name: string; directory: string; irreplaceable: boolean }>

/** The guidance for the Browser tool: how to drive a page, sign in and hand the page to a person. */
export const OFFICIAL_SKILLS: readonly OfficialSkill[] = Object.freeze([
  Object.freeze({
    name: 'browser-use',
    directory: fileURLToPath(new URL('../skills/browser-use', import.meta.url)),
    irreplaceable: false,
  }),
])
