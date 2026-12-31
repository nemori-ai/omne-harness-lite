#!/usr/bin/env python3
"""Runs every GenerationCall configuration with the pinned TLC and judges each result.

The positive configuration must exit 0 with a completed search. A liveness control must exit 13
with the temporal properties violated and no invariant violated. A safety control must exit 12
with exactly its named invariant violated; the reachability witness is one of those. Logs, state directories and a
summary with the model/config digests go to --out, never into this directory.
"""
import argparse, hashlib, json, os, pathlib, re, subprocess, time
ROOT = pathlib.Path(__file__).resolve().parent
MODULE = 'GenerationCall'
JAR_SHA256 = '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88'
CASES = [('positive', None), ('positive-inputs', None),
         ('send-unread', 'safety:SentWithAllInputs'), ('read-after-send', 'safety:MaterialFailedUnsent'),
         ('failed-material-reachable', 'safety:NeverFailedMaterial'),
         ('completed-with-inputs-reachable', 'safety:NeverCompletedWithInputs'),
         ('resubmit-on-takeover', 'safety:OneSubmission'), ('lost-with-job', 'safety:RuntimeLostOnlyWithoutJob'),
         ('seal-before-store', 'safety:SealedAreHeld'), ('settle-early', 'safety:CompletedHasStoredProducts'),
         ('interrupt-on-request', 'safety:InterruptedHonest'), ('no-deadline', 'liveness'),
         ('deadline-discards', 'safety:DeadlineKeepsFinished'),
         ('completed-reachable', 'safety:NeverCompleted'), ('completed-sync-reachable', 'safety:NeverCompletedSync'),
         ('completed-after-crash-reachable', 'safety:NeverCompletedAfterCrash'),
         ('completed-after-cancel-reachable', 'safety:NeverCompletedAfterCancel'),
         ('interrupted-after-submit-reachable', 'safety:NeverInterruptedAfterSubmit'),
         ('failed-output-reachable', 'safety:NeverFailedOutput'),
         ('failed-deadline-reachable', 'safety:NeverFailedDeadline'),
         ('failed-runtime-reachable', 'safety:NeverFailedRuntime'),
         ('partly-held-reachable', 'safety:NeverPartlyHeldOnFailure'),
         ('positive-uploads', None), ('submit-before-upload', 'safety:UploadedBeforeSubmit'),
         ('resubmit-after-upload', 'safety:OneSubmission'),
         ('uploaded-unsubmitted-reachable', 'safety:NeverSettledUploadedUnsubmitted'),
         ('completed-after-upload-crash-reachable', 'safety:NeverCompletedAfterUploadCrash'),
         ('deadline-from-prepare', 'safety:DeadlineFromSend'), ('send-stale', 'safety:SentFresh'),
         ('unsent-after-send', 'safety:UnsentHonest'),
         ('failed-unsent-reachable', 'safety:NeverFailedUnsent'),
         ('late-drops-handle', 'liveness'), ('gives-up-unasked', 'liveness'),
         ('held-after-deadline-reachable', 'safety:NeverHeldAfterDeadline'),
         ('unkept-fails', 'safety:JobOutputLostOnlyExpired'), ('unkept-outlives-deadline', 'liveness'),
         ('completed-after-unkept-reachable', 'safety:NeverCompletedAfterUnkept'),
         ('held-after-unkept-reachable', 'safety:NeverDeadlineAfterUnkept')]
parser = argparse.ArgumentParser()
parser.add_argument('--case')
parser.add_argument('--jar', default=os.environ.get('TLA2TOOLS_JAR'))
parser.add_argument('--out', required=True)
parser.add_argument('--timeout', type=int, default=900, help='seconds per configuration')
args = parser.parse_args()
if not args.jar:
    parser.error('--jar or TLA2TOOLS_JAR is required')
JAR = pathlib.Path(args.jar).resolve()
if not JAR.is_file() or hashlib.sha256(JAR.read_bytes()).hexdigest() != JAR_SHA256:
    parser.error('expected the pinned TLC 1.7.4 jar')
if args.case and args.case not in {c for c, _ in CASES}:
    parser.error('unknown case')
OUT = pathlib.Path(args.out).resolve()
(OUT / 'logs').mkdir(parents=True, exist_ok=True)
env = {**os.environ, 'NO_COLOR': '1', 'TERM': 'dumb', 'LC_ALL': 'C'}
results = []
for case, expected in CASES:
    if args.case and args.case != case:
        continue
    name = f'{MODULE}-{case}'
    cmd = ['java', '-Xmx768m', '-XX:+UseParallelGC', '-cp', str(JAR), 'tlc2.TLC', '-workers', '1',
           '-cleanup', '-metadir', str(OUT / 'states' / name), '-config', f'{name}.cfg', f'{MODULE}.tla']
    started = time.monotonic()
    try:
        run = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             timeout=args.timeout, env=env)
        output, code = run.stdout, run.returncode
    except subprocess.TimeoutExpired as error:
        output = error.stdout.decode() if isinstance(error.stdout, bytes) else (error.stdout or '')
        code = 124
    (OUT / 'logs' / f'{name}.log').write_text(output)
    violations = re.findall(r'Invariant (\w+) is violated', output)
    complete = code == 0 and 'Model checking completed. No error has been found.' in output
    temporal = 'Temporal properties were violated.' in output
    if expected is None:
        passed = complete
    elif expected == 'liveness':
        passed = code == 13 and temporal and violations == []
    else:
        passed = code == 12 and not temporal and violations == [expected.split(':', 1)[1]]
    stats = re.findall(r'([\d,]+) states generated, ([\d,]+) distinct states found, ([\d,]+) states left on queue.', output)
    result = {'case': name, 'expected': expected, 'temporalViolated': temporal, 'exitCode': code, 'passed': passed,
              'violations': violations, 'seconds': round(time.monotonic() - started, 3),
              'statesGenerated': stats[-1][0] if stats else None, 'distinctStates': stats[-1][1] if stats else None,
              'modelSha256': hashlib.sha256((ROOT / f'{MODULE}.tla').read_bytes()).hexdigest(),
              'configSha256': hashlib.sha256((ROOT / f'{name}.cfg').read_bytes()).hexdigest(), 'command': cmd}
    results.append(result)
    print(json.dumps(result), flush=True)
summary = {'jar': str(JAR), 'jarSha256': JAR_SHA256,
           'java': subprocess.run(['java', '-version'], capture_output=True, text=True).stderr,
           'cases': results, 'passed': all(r['passed'] for r in results)}
(OUT / ('summary-' + args.case + '.json' if args.case else 'summary.json')).write_text(json.dumps(summary, indent=2) + '\n')
raise SystemExit(0 if summary['passed'] else 1)
