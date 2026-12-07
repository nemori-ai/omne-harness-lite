import { join } from 'node:path'
import {
  directoryServed,
  offerServed,
  SERVED_DEFINITIONS_DIRECTORY,
  servedDefinitionsKey,
} from '../rows/agent-adoptions/served-definitions.ts'
import type { EntryObjectModule } from '../types.ts'

/** What deployments on this state root served, kept under it; the `agent-adoptions` row keeps and reads it. */
export const servedDefinitions: EntryObjectModule = {
  name: servedDefinitionsKey,
  implementation: 'real',
  install(scope, env) {
    offerServed(scope, directoryServed(join(env.stateRoot, SERVED_DEFINITIONS_DIRECTORY)))
  },
}
