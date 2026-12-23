import { computerProtocol, KEEP_OUT_SETTING } from '@omne-harness/computer-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { readTenantText } from '@omne-harness/public-contract'
import { needProtocol, type RenderPointSink } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { computerParts } from './parts.ts'
import {
  KeepOutControl,
  type ComputerClient,
  type KeepOutSubject,
} from './view/keep-out-control.tsx'

export type ComputerUiOptions = Readonly<{
  /** Where a setting is drawn by the kind of its value. */
  settingControl: RenderPointSink<KeepOutSubject & Readonly<{ schema: JsonValue }>>
}>

const isKeepOut = (schema: JsonValue): boolean =>
  schema.kind === 'object' &&
  schema.entries.some(
    ({ key, value }) =>
      key === 'title' && value.kind === 'string' && value.value === KEEP_OUT_SETTING.title,
  )

/** Draws the list of applications an agent keeps out of where the settings page would draw text; every other list stays as it was. */
export function createComputerUiModule({ settingControl }: ComputerUiOptions) {
  return defineUiModule({
    name: 'computer-ui',
    needs: { computer: needProtocol<ComputerClient>(computerProtocol) },
    apply(shell, { computer: client }) {
      for (const part of computerParts) part.declare(shell)
      settingControl.put(shell, 'array', ({ scope, subject, generic }) => {
        const tenant = scope === undefined ? undefined : readTenantText(scope)
        if (tenant === undefined || !isKeepOut(subject.schema)) return generic()
        return (
          <KeepOutControl
            client={client}
            tenant={tenant}
            subject={subject}
            openDenied={() => shell.navigate('assets', 'tool:Computer')}
          />
        )
      })
    },
  })
}
