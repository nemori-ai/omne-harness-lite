import type { Context } from '@deepseek-ai/cordis'
import {
  toolCatalogKey,
  toolProgramAdmissionKey,
  toolReleaseDetailsKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { createLocalProgramCalls, type LocalProgramCalls } from '@omne-harness/tool-host-local'
import { sourcedEntriesOf } from '../../entry/tool-entry-sources.ts'
import {
  createProgramFunctions,
  createProgramTargetRequests,
  type ProgramRequestPorts,
} from '../../entry/tool-program-requests.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import { domainAnswersOf } from '../tool-companions.ts'
import { currentHeldTool } from '../tool-host/held-current.ts'
import { modelsCoursesOf } from '../model-tools/course.ts'
import { toolSettingReadsOf } from '../tool-host/setting-reads.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { toolPlacesOf } from '../tool-runtime/tool-places.ts'
import { argumentsCheckOf } from './arguments-check.ts'
import { releaseCatalogViewOf } from './catalog-view.ts'

/** A position asks again an admission that could not answer: soon at first, and every five seconds while it goes on. */
const ADMISSION_RETRY = { retryMs: 250, retryCapMs: 5000 }

/** Every lookup is lazy: the bindings row is installed before the runtime and the admission exist. */
export function createReleaseProgramCalls(ctx: Context): LocalProgramCalls<unknown> {
  const bundle = () => toolRuntimeHolder(ctx).bundle?.value
  const ports: ProgramRequestPorts = {
    details: () => ctx.get(toolReleaseDetailsKey, false),
    release: () => releaseOf(ctx),
    catalog: () => ctx.get(toolCatalogKey, false),
    view: () => releaseCatalogViewOf(ctx),
    held: (access, name) => currentHeldTool(ctx, access, name),
    sourced: () => sourcedEntriesOf(ctx),
    places: toolPlacesOf(ctx),
    ...toolSettingReadsOf(ctx),
    courseOf: modelsCoursesOf(ctx),
    answeredByDomain: domainAnswersOf(ctx),
  }
  return createLocalProgramCalls<unknown>({
    source: () => bundle()?.programSources(),
    runtime: () => bundle()?.programs(),
    children: () => bundle()?.children(),
    admission: () => ctx.get(toolProgramAdmissionKey, false),
    functions: createProgramFunctions(ports),
    prepareTarget: createProgramTargetRequests(ports),
    checkArguments: argumentsCheckOf(ctx),
    ...ADMISSION_RETRY,
  })
}
