import { fileURLToPath } from 'node:url'

/** A skill package this member brings with the release: its name and the directory that holds it. */
export type OfficialSkill = Readonly<{ name: string; directory: string }>

/** The skills the release brings for the categories this member owns: how a skin, a plugin and a desktop widget are written, and how to get an outside service's tools. */
export const OFFICIAL_SKILLS: readonly OfficialSkill[] = Object.freeze([
  Object.freeze({
    name: 'skin-authoring',
    directory: fileURLToPath(new URL('../skills/skin-authoring', import.meta.url)),
  }),
  Object.freeze({
    name: 'extending-the-app',
    directory: fileURLToPath(new URL('../skills/extending-the-app', import.meta.url)),
  }),
  Object.freeze({
    name: 'connect-service',
    directory: fileURLToPath(new URL('../skills/connect-service', import.meta.url)),
  }),
  Object.freeze({
    name: 'widget-authoring',
    directory: fileURLToPath(new URL('../skills/widget-authoring', import.meta.url)),
  }),
])
