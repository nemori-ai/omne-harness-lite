import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { chatNeedOf } from '@omne-harness/model-contract'
import type { ModelProfiles } from '@omne-harness/model-contract/provider'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import {
  courseNote,
  courseText,
  modelsParameterCodec,
  settleCourse,
} from '@omne-harness/model-tools'
import {
  decodeCommandCallText,
  type ToolCallFields,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import { LISTING_REQUIREMENT_SOURCE } from '../model-access/index.ts'

type Access = Readonly<{ principal: unknown; tenant: TenantId }>
type Asked = Readonly<{
  definition: ToolDefinition
  effectiveArguments: string
  /** The settings that hold for the call, by item. */
  settings: ReadonlyMap<string, unknown>
}>
/** What a tool settles of the way a call goes before it is accepted: what is said of it, and what its executor is given. */
export type CallCourse = Readonly<{ note: string }> & Pick<ToolCallFields, 'course'>
export type CallCourses = (asked: Asked, access: Access) => Promise<CallCourse | undefined>

function questionOf({ definition, effectiveArguments }: Asked) {
  if (definition.name !== 'Models' || definition.kind !== 'commands') return undefined
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('failure' in call) return undefined
  const { command, params } = call.ok
  if (command !== 'chat' && command !== 'decide') return undefined
  const text = writeJsonText(params)
  const given = { original: text, effective: text, complete: true } as const
  const asked = modelsParameterCodec(command).parse(given)
  if ('failure' in asked) return undefined
  return asked.ok.command === 'chat' || asked.ok.command === 'decide' ? asked.ok : undefined
}

/** The course of a question Models puts to a model, settled once for the receipt and the request; undefined for any other call. */
export function modelsCourses(profiles: () => ModelProfiles<unknown> | undefined): CallCourses {
  return async (asked, access) => {
    const question = questionOf(asked)
    if (question === undefined) return undefined
    const course = await settleCourse(question, asked.settings, async route => {
      const required = chatNeedOf({ modalities: ['text'], source: LISTING_REQUIREMENT_SOURCE })
      const read = await profiles()
        ?.resolve({ ...access, route, required })
        .catch(() => undefined)
      if (read === undefined || 'failure' in read || read.ok.kind !== 'resolved') return null
      const { definition } = read.ok.profile
      return definition.kind === 'llm' && definition.batch === true
    })
    const kept = courseText(course)
    return { note: courseNote(question, course), ...(kept === undefined ? {} : { course: kept }) }
  }
}

export const modelsCoursesOf = (ctx: Context): CallCourses =>
  modelsCourses(() => ctx.get(modelProfilesKey, false))
