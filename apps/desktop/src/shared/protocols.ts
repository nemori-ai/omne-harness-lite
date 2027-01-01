import { agentProtocol } from '@omne-harness/agent-protocol'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import { browserProtocol } from '@omne-harness/browser-protocol'
import { computerProtocol } from '@omne-harness/computer-protocol'
import { calendarProtocol } from '@omne-harness/calendar-protocol'
import { canvasProtocol } from '@omne-harness/canvas-protocol'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { goalProtocol } from '@omne-harness/goal-ui/protocol'
import { humanInterventionProtocol } from '@omne-harness/human-intervention-protocol'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { imProtocol } from '@omne-harness/im-ui/protocol'
import { interfaceProtocol } from '@omne-harness/interface-protocol'
import { liveProtocol } from '@omne-harness/live-protocol'
import { longRunProtocol } from '@omne-harness/long-run-ui/protocol'
import { mcpProtocol } from '@omne-harness/mcp-protocol'
import { mediaProtocol } from '@omne-harness/media-protocol'
import { modelProtocol } from '@omne-harness/model-protocol'
import { notificationProtocol } from '@omne-harness/notification-protocol'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import type { ProtocolContract } from '@omne-harness/public-contract'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { sessionDiagnosticsProtocol } from '@omne-harness/session-diagnostics-protocol'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { slashCommandProtocol } from '@omne-harness/slash-command-protocol'
import { toolProtocol } from '@omne-harness/tool-protocol'
import { usageProtocol } from '@omne-harness/usage-protocol'
import { workspaceProtocol } from '@omne-harness/workspace-protocol'

export const domainProtocols: readonly ProtocolContract[] = [
  identityProtocol,
  sessionProtocol,
  sessionDiagnosticsProtocol,
  slashCommandProtocol,
  assetsProtocol,
  humanInterventionProtocol,
  goalProtocol,
  longRunProtocol,
  imProtocol,
  toolProtocol,
  scheduleProtocol,
  calendarProtocol,
  notificationProtocol,
  modelProtocol,
  usageProtocol,
  mediaProtocol,
  workspaceProtocol,
  pluginProtocol,
  mcpProtocol,
  canvasProtocol,
  browserProtocol,
  computerProtocol,
  drbProtocol,
  interfaceProtocol,
  liveProtocol,
  agentProtocol,
]
