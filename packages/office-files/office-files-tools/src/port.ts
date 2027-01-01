import type { OfficeLayout } from '@omne-harness/office-files-engine'
import { contextPort } from '@omne-harness/tool-definitions/authoring'

const port = contextPort<OfficeLayout>()
/** What counts and draws for one call: attached while the plugin that brings it stands. */
export const attachOfficeLayout = port.attach
export const officeLayoutOf = port.of
