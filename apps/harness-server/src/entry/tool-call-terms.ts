import type { Access } from '@omne-harness/legal-identity'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { type FixedToolRequest, type ToolAvailability } from '@omne-harness/tool-contract'
import type { CallCourse, CallCourses } from '../rows/model-tools/course.ts'
import { toolLimitsOf, type SettledCall, type ToolSettingReads } from './tool-limits.ts'

/** What the settings of a tool say of its calls, and what the tool settles from them of the way a call goes; `courseOf` is undefined when it settles nothing. */
export type CallTermReads = ToolSettingReads & Readonly<{ courseOf?: CallCourses }>
export type CallTerms = Readonly<{
  limits: SettledCall['limits']
  course: CallCourse | undefined
}>

type Called = Pick<FixedToolRequest, 'command' | 'arguments'> &
  Readonly<{ availability: Extract<ToolAvailability, { kind: 'available' }> }>

/** The one place that settles the terms of a call, whoever makes it: the model, Tools for it, or a program. */
export async function callTermsOf(
  called: Called,
  access: Access<unknown>,
  reads: CallTermReads,
): Promise<Outcome<CallTerms, string>> {
  const settled = await toolLimitsOf(called, access.tenant, reads)
  if ('failure' in settled) return settled
  const { limits, settings } = settled.ok
  const { definition, layer } = called.availability
  const effectiveArguments = called.arguments.effective
  const course =
    layer.kind === 'tenant'
      ? undefined
      : await reads.courseOf?.({ definition, effectiveArguments, settings }, access)
  return succeed({ limits, course })
}
