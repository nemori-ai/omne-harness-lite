// Who looks at the bytes of a model request instead of the conversation in it, and why: the list may only shrink
// (model-request-read-once).
export const RAW_REQUEST_READERS: Readonly<Record<string, string>> = {
  'apps/harness-server/tests/fixtures/gateway-wire.spec.ts':
    'tests how the three interfaces are read and written',
  'apps/harness-server/tests/lab/model-script-cache.spec.ts':
    'the simulated cache cuts the bytes themselves',
  'apps/harness-server/tests/lab/model-script-provider.spec.ts':
    'writes a request to give the script',
  'apps/harness-server/tests/lab/model-script.spec.ts': 'writes a request to give the script',
  'apps/harness-server/tests/lab/placement-gaps/d-support.ts':
    'a server of its own for transcriptions, which are no conversation',
  'apps/harness-server/tests/lab/readings.spec.ts': 'counts and digests the bytes',
  'apps/harness-server/tests/live-matrix/reconcile.ts':
    'replays recorded bytes through the simulated cache',
  'apps/harness-server/tests/rows/agent-loops/structured-release.spec.ts':
    'asserts how each interface writes the output schema',
  'apps/harness-server/tests/rows/media-model-source/file-release.spec.ts':
    'asserts the part each interface sends a file as, and that no plugin goes with it',
  'apps/harness-server/tests/rows/media-model-source/heard-audio-release.spec.ts':
    'asserts the size of the request',
  'apps/harness-server/tests/rows/media-model-source/tool-sounds-over-limit-release.spec.ts':
    'asserts the size of the request',
  'apps/harness-server/tests/rows/models/fal-upload-release.spec.ts':
    'keeps the bytes of an uploaded file',
  'apps/harness-server/tests/rows/models/song-release.spec.ts':
    'asserts the whole request of a song',
  'apps/harness-server/tests/rows/workspace-guidance-native-prefix-permissions.spec.ts':
    'asserts that the prefix is the same bytes',
  'apps/harness-server/tests/rows/workspace-guidance-partial-release.spec.ts':
    'asserts the result as it goes out',
  'apps/harness-server/tests/rows/workspace-guidance-process-restart.spec.ts':
    'asserts the size of the request',
}
