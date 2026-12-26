import { fileURLToPath } from 'node:url'

/** The Agent definition the goal brings with the release: the one its examinations are run with. */
export const OFFICIAL_AGENTS: readonly Readonly<{ name: string; directory: string }>[] =
  Object.freeze([
    Object.freeze({
      name: 'examiner',
      directory: fileURLToPath(new URL('../agents/examiner', import.meta.url)),
    }),
  ])
