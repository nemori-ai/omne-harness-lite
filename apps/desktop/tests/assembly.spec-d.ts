import { expectTypeOf, it } from 'vitest'
import { assetGovernanceKey, assetsCategoryPage } from '@omne-harness/assets-ui/cordis'
import { canvasElement, canvasIntake, canvasPicker } from '@omne-harness/canvas-ui/cordis'
import { createDrbUiModule, drbAttachedKey, drbChoicesKey } from '@omne-harness/drb-ui/cordis'
import { fileViewerKey } from '@omne-harness/file-view-ui/cordis'
import { createMcpUiModule } from '@omne-harness/mcp-ui/cordis'
import { modelChoicesKey } from '@omne-harness/model-ui/cordis'
import { inboxSections, notificationObjectPicker } from '@omne-harness/notification-ui/cordis'
import {
  createMediaUiModule,
  mediaFileSourcesKey,
  mediaPictureIntakeKey,
} from '@omne-harness/media-ui/cordis'
import {
  createSessionUiModule,
  sessionComposerIntakeKey,
  sessionPickerKey,
  sessionReadsSourceKey,
  sessionResourcesKey,
} from '@omne-harness/session-ui/cordis'
import { serviceKey } from '@omne-harness/shell-contract'
import { createToolUiModule } from '@omne-harness/tool-ui/cordis'
import { workspaceChoicesKey } from '@omne-harness/workspace-ui/cordis'

it('the asset governance key fits the port MCP declares', () => {
  expectTypeOf(createMcpUiModule).toBeCallableWith({
    page: assetsCategoryPage,
    governance: assetGovernanceKey,
  })
})

it('a key for a port of another shape does not compile at the assembly', () => {
  const counted = serviceKey<{
    open: (tenantText: string, category: string) => { getSnapshot: () => number }
  }>('counted')
  // @ts-expect-error the snapshot is not what MCP reads
  createMcpUiModule({ page: assetsCategoryPage, governance: counted })
  const byTenantId = serviceKey<{
    open: (tenant: { organization: string }, category: string) => unknown
  }>('by-tenant-id')
  // @ts-expect-error the port is opened by tenant text, not by a tenant object
  createMcpUiModule({ page: assetsCategoryPage, governance: byTenantId })
})

it('the list Model gives fits what the session interface takes for one', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ modelChoices: modelChoicesKey })
})

it('a list of another shape does not compile at the assembly', () => {
  const byNumber = serviceKey<{ list: (tenant: number) => Promise<never> }>('by.number')
  // @ts-expect-error the session interface asks for the list by tenant text
  createSessionUiModule({ modelChoices: byNumber })
  const names = serviceKey<{ list: (tenant: string) => Promise<readonly string[]> }>('by.names')
  // @ts-expect-error a list of names is not a listing that says whether each can be picked
  createSessionUiModule({ modelChoices: names })
})

it('the list Workspace gives fits what the session interface takes for one', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ workspaceChoices: workspaceChoicesKey })
  // @ts-expect-error a list of models is not a list of workspaces
  createSessionUiModule({ workspaceChoices: modelChoicesKey })
})

it('the reads the diagnostics give fit what the session interface takes, and what the session gives fits the drafts media takes', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ blockReads: sessionReadsSourceKey })
  expectTypeOf(createMediaUiModule).toBeCallableWith({ drafts: sessionComposerIntakeKey })
  // @ts-expect-error a list of models is not what takes the attachments of a draft
  createMediaUiModule({ drafts: modelChoicesKey })
})

it('the points the canvas declares fit the drawings media puts on them', () => {
  expectTypeOf(createMediaUiModule).toBeCallableWith({ canvasElement, canvasIntake })
  // @ts-expect-error the drawing of a thing on the canvas is not how files are taken in
  createMediaUiModule({ canvasIntake: canvasElement })
})

it('the canvas points fit what the session interface draws and picks by, and not the other way round', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ canvasElement, canvasPicker })
  // @ts-expect-error the picker is not given the frame and the reference a drawing on the paper reads
  createSessionUiModule({ canvasElement: canvasPicker })
  // @ts-expect-error what is handed in for files is not what the search gives a picker
  createSessionUiModule({ canvasPicker: canvasIntake })
})

it('the picture intake media provides fits what the session interface takes for one', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ pictureIntake: mediaPictureIntakeKey })
  // @ts-expect-error the drafts the session takes in are not what turns bytes into attachments
  createSessionUiModule({ pictureIntake: sessionComposerIntakeKey })
  const byBlob = serviceKey<{
    take: (tenant: string, pictures: readonly { name: string; bytes: Blob }[]) => Promise<never>
  }>('by.blob')
  // @ts-expect-error the session hands pictures as bytes, not as blobs
  createSessionUiModule({ pictureIntake: byBlob })
})

it('who makes a source of a file and who draws one fit what the session interface takes to preview it', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({
    fileSources: mediaFileSourcesKey,
    fileViewer: fileViewerKey,
  })
  // @ts-expect-error what draws a file does not make its source
  createSessionUiModule({ fileSources: fileViewerKey })
  const byBytes = serviceKey<{ draw: (file: { bytes: Uint8Array }) => null }>('by.bytes')
  // @ts-expect-error the session hands over a source, never the bytes of the file
  createSessionUiModule({ fileViewer: byBytes })
})

it('the DRBs the DRB interface lists fit what the session interface takes beside the workspaces', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ drbChoices: drbChoicesKey })
  // @ts-expect-error a list of workspaces does not name the title of one DRB
  createSessionUiModule({ drbChoices: workspaceChoicesKey })
})

it('what the DRB interface tells of the workspaces attached to a session, and changes of them, fit what the session interface takes', () => {
  expectTypeOf(createSessionUiModule).toBeCallableWith({ attachedPlaces: drbAttachedKey })
  // @ts-expect-error a list of DRBs changes nothing of what is attached
  createSessionUiModule({ attachedPlaces: drbChoicesKey })
})

it('the workspaces a session has, as the session interface tells them, fit what a call of Files is told by', () => {
  expectTypeOf(createToolUiModule).toBeCallableWith({ places: sessionResourcesKey })
  // @ts-expect-error a list of sessions does not tell where a workspace is
  createToolUiModule({ places: sessionPickerKey })
})

it('the sessions the session interface lists fit what the DRB page picks one from', () => {
  expectTypeOf(createDrbUiModule).toBeCallableWith({ sessions: sessionPickerKey })
  // @ts-expect-error a list of DRBs is not a list of sessions
  createDrbUiModule({ sessions: drbChoicesKey })
})

it('the point of pickers on the notification page fits where the DRB interface puts its picker', () => {
  expectTypeOf(createDrbUiModule).toBeCallableWith({ objectPickers: notificationObjectPicker })
  // @ts-expect-error the point of a section of the notification page draws no picker
  createDrbUiModule({ objectPickers: inboxSections })
})
