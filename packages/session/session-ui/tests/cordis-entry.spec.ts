import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/session-ui/cordis')

it('Cordis 入口给出界面模块与读法的小模块、跳到对话页的对象写法、三个位置标识、十一个拓展点与它们的名字、交模型、工作区与 DRB 列表的三个口、挑一个会话的口、读一个会话此刻在哪里工作的口、在预览里打开一个文件的口、交回附件的口、给别的模块写输入框的口、哪几轮已经结束的口、建成了新会话的口、点名侧边页签的口、读法的口和来源', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'CONVERSATION_PAGE',
    'RESULT_VIEW_BLOCK',
    'SESSION_AGENT_SIDE',
    'SESSION_BLOCK_RENDER',
    'SESSION_CALL_DETAIL',
    'SESSION_COMPOSER_ATTACHMENTS',
    'SESSION_DOCK',
    'SESSION_LIST',
    'SESSION_MENTION_OPEN',
    'SESSION_RUN_FAILURE',
    'SESSION_SIDE',
    'SESSION_STATUS',
    'SESSION_TOOL_CALL',
    'conversationTarget',
    'createSessionUiModule',
    'sessionAgentSide',
    'sessionBlockRender',
    'sessionCallDetail',
    'sessionComposerAttachments',
    'sessionComposerIntakeKey',
    'sessionComposerKey',
    'sessionDock',
    'sessionDoingKey',
    'sessionMentionOpen',
    'sessionModelChoiceKey',
    'sessionNewChoices',
    'sessionOpeningKey',
    'sessionParts',
    'sessionPickerKey',
    'sessionPointingKey',
    'sessionPreviewKey',
    'sessionReadsSourceKey',
    'sessionReadsUiModule',
    'sessionResourcesKey',
    'sessionRunFailure',
    'sessionRunsEndedKey',
    'sessionSaveHearingKey',
    'sessionSide',
    'sessionSideOpenerKey',
    'sessionStatus',
    'sessionToolCall',
    'sessionUiModule',
    'sessionVerbs',
    'sessionsCreatedKey',
  ])
  expect(cordis['sessionReadsSourceKey']).toBe('session.block-reads-source')
  expect(cordis['sessionRunsEndedKey']).toBe('session.runs-ended')
  expect(cordis['sessionReadsUiModule']).toMatchObject({
    name: 'session-reads-ui',
  })
  expect(cordis['SESSION_SIDE']).toBe('session.side')
  expect(cordis['sessionDock']).toMatchObject({ name: 'session.dock' })
  expect(cordis['sessionSide']).toMatchObject({ name: 'session.side' })
  expect(cordis['sessionUiModule']).toMatchObject({
    name: 'session-ui',
  })
  expect(cordis['SESSION_DOCK']).toBe('session.dock')
  expect(cordis['sessionCallDetail']).toMatchObject({ name: 'session.call-detail' })
  expect(cordis['SESSION_RUN_FAILURE']).toBe('session.run-failure')
  expect(cordis['sessionRunFailure']).toMatchObject({ name: 'session.run-failure' })
})
