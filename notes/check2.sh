tmp/ws/go.sh '
bd packages/workspace/workspace-protocol
(cd packages/workspace/workspace-protocol && OMNE_CONTRACT_SNAPSHOT=append pnpm exec vitest run --typecheck.enabled=false --mode fast tests/contract-snapshot.spec.ts 2>&1 | grep Tests)
cp packages/workspace/workspace-protocol/contract/v1.json /work/home/a-v1.json
r packages/workspace/workspace-protocol --mode fast
r packages/workspace/workspace --mode fast
r packages/workspace/workspace-ui --mode fast --testTimeout=60000
r packages/file-view/file-view-ui --mode fast --testTimeout=60000 tests/typed-file.spec.tsx tests/draft-shelf.spec.ts
r apps/harness-server --mode fast tests/rows/workspace/ tests/rows/work-unit
export TMPDIR=/work/home/tmp OMNE_WALK_CHROME=/work/home/chromium/run
r packages/file-view/file-view-ui --mode slow tests/typing-in-a-browser.spec.ts
r packages/workspace/workspace-local --mode slow
r packages/workspace/workspace-copies-git --mode slow tests/file-draft.spec.ts'
$MATERIALS/leaf/run.sh a 'cat /work/home/a-v1.json' > tmp/ws/v1.json
