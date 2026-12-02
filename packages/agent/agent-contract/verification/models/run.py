#!/usr/bin/env python3
"""Run TLC on CardRounds.tla serially and keep the evidence.

Usage, from the repository root, through the test slot:

    node scripts/with-test-slot.mjs --want 4 --min 4 python3 packages/agent/agent-contract/verification/models/run.py [case ...]

TLC runs FORMAL_WORKERS workers (default 4); ask for that many tokens.

A case is the name of a configuration file without `.cfg`. Without a case every control runs. The exit
code is 0 when every control passed. See ../formal-mapping.md for what each control stands for.
"""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
# The terminal states of CardRounds.tla (the batch applied, the cards settled) are not deadlocks, so
# TLC runs it with -deadlock.
MODEL = ROOT / 'CardRounds.tla'

# Each check case: the configuration and what TLC must report. None is a positive control; a
# string names the property whose violation the negative control must hit.
CHECKS = {
    # Positive controls, reachability witnesses (a "Never..." invariant that a reachable path must
    # violate) and negative controls. See ../formal-mapping.md, "性质与负控".
    'cardrounds-safety': None,
    'cardrounds-safety-wide': None,
    'cardrounds-progress': None,
    'cardrounds-settle': None,
    'cardrounds-reach-two-rounds': 'NeverTwoRoundsApplied',
    'cardrounds-reach-exclusion': 'NeverPresentAfterExclusion',
    'cardrounds-reach-lookup': 'NeverLookupAfterCrash',
    'cardrounds-reach-mixed': 'NeverMixedSettlement',
    'cardrounds-reach-fail-after-answer': 'NeverFailAfterAnswer',
    'cardrounds-reach-denied': 'NeverDeniedInvalidation',
    'cardrounds-reach-late-creation': 'NeverLateCreationSettled',
    'cardrounds-bad-nobarrier': 'BarrierBeforePresent',
    'cardrounds-bad-newround': 'OncePresent',
    'cardrounds-bad-noinvalidate': 'ClosedLeavesNoLiveCard',
    'cardrounds-bad-asnone': 'ClosedLeavesNoLiveCard',
    'cardrounds-bad-rehandback': 'OnceHandBack',
    'cardrounds-bad-partial': 'AllAnsweredBeforeHandBack',
    'cardrounds-bad-late': 'NoAdoptAfterStop',
    'cardrounds-bad-invalidasanswer': 'NoAnswerAfterInvalidate',
    'cardrounds-bad-timeout': 'NoFabricatedAnswer',
    'cardrounds-bad-holdslot': 'WaitHoldsNoSlot',
    'cardrounds-bad-rewind': 'RecoveryMonotone',
    'cardrounds-bad-noresume': 'Progress',
}
# The liveness property is the only PROPERTY of its configurations; TLC's temporal report does not
# name it, so the negative control is read through that configuration.
TEMPORAL = {'Progress'}

if not os.environ.get('OMNE_TEST_SLOT_HELD'):
    sys.exit('Run through the repository scripts/with-test-slot.mjs')
jar = Path(os.environ.get('TLA2TOOLS_JAR', str(Path.home() / '.local/share/omne-tools/tlaplus/tla2tools-1.7.4.jar')))
java = os.environ.get('JAVA_BIN', 'java')
budget = int(os.environ.get('FORMAL_BUDGET_SECONDS', '1200'))
workers = os.environ.get('FORMAL_WORKERS', '4')
heap = os.environ.get('FORMAL_HEAP', '-Xmx4096m')
repo = Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], cwd=ROOT, text=True).strip())
output = Path(os.environ.get('FORMAL_OUTPUT_DIR', str(repo / 'tmp/formal/agent-contract-cardrounds/runs'))).resolve()
run_dir = output / dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
run_dir.mkdir(parents=True)
for source in [MODEL, Path(__file__).resolve(), *ROOT.glob('*.cfg')]:
    shutil.copy2(source, run_dir / source.name)
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
env = {**os.environ, 'LC_ALL': 'C', 'TERM': 'dumb', 'NO_COLOR': '1'}
metadata = {
    'java': java,
    'javaVersion': subprocess.run([java, '-version'], capture_output=True, text=True, env=env).stderr,
    'jar': str(jar), 'jarSha256': sha(jar), 'modelSha256': sha(MODEL),
    'sourceHead': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
    'slot': os.environ['OMNE_TEST_SLOT_HELD'], 'heap': heap, 'workers': workers,
    'perCaseBudgetSeconds': budget, 'requested': sys.argv[1:], 'results': [],
}


def tlc(case):
    """Runs TLC on one configuration and answers the exit code, the log and the time."""
    folder = run_dir / case
    folder.mkdir(exist_ok=True)
    cmd = [java, heap, '-XX:+UseParallelGC', '-cp', str(jar), 'tlc2.TLC', '-workers', workers,
           '-fp', '0', '-metadir', str(folder / 'states'), '-deadlock',
           '-config', str(run_dir / f'{case}.cfg'), str(run_dir / MODEL.name)]
    started = dt.datetime.now(dt.timezone.utc).isoformat()
    tick = time.monotonic()
    timed_out = False
    with (folder / 'tlc.log').open('w') as log:
        try:
            completed = subprocess.run(cmd, cwd=run_dir, stdout=log, stderr=subprocess.STDOUT,
                                       timeout=budget, env=env)
            code = completed.returncode
        except subprocess.TimeoutExpired:
            timed_out = True
            code = None
    text = (folder / 'tlc.log').read_text()
    shutil.rmtree(folder / 'states', ignore_errors=True)
    return {'command': cmd, 'startedAt': started, 'endedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
            'seconds': round(time.monotonic() - tick, 3), 'exitCode': code, 'timedOut': timed_out,
            'log': str(folder / 'tlc.log')}, text


def violated(text):
    found = re.findall(r'(?:Invariant|Action property) (\w+) is violated', text)
    if 'Temporal properties were violated' in text:
        found.append('temporal')
    return found


def check(case):
    wanted = CHECKS[case]
    result, text = tlc(case)
    found = violated(text)
    if wanted is None:
        passed = (not result['timedOut'] and result['exitCode'] == 0 and
                  'Model checking completed. No error has been found.' in text)
    elif wanted in TEMPORAL:
        passed = (not result['timedOut'] and result['exitCode'] != 0 and found == ['temporal'] and
                  'The following behavior constitutes a counter-example' in text)
    else:
        passed = (not result['timedOut'] and result['exitCode'] != 0 and found == [wanted] and
                  'The behavior up to this point is' in text)
    result.update({'case': case, 'configSha256': sha(ROOT / f'{case}.cfg'), 'expected': wanted,
                   'violated': found, 'passed': passed,
                   'tlcVersion': next((l for l in text.splitlines() if l.startswith('TLC2')), None),
                   'stateStatistics': re.findall(r'^.*states generated.*$', text, re.M),
                   'depth': re.findall(r'^The depth.*$', text, re.M)})
    return result


cases = sys.argv[1:] or [*CHECKS]
if any(case not in CHECKS for case in cases):
    sys.exit('Unknown configuration')
for case in cases:
    result = check(case)
    metadata['results'].append(result)
    (run_dir / 'results.json').write_text(json.dumps(metadata, indent=2) + '\n')
    print(json.dumps({k: result[k] for k in ('case', 'exitCode', 'expected', 'violated', 'seconds', 'passed')}), flush=True)
    if result['timedOut']:
        print('Stopped after a run that did not finish; the remaining cases were not executed.', flush=True)
        break
(run_dir / 'results.json').write_text(json.dumps(metadata, indent=2) + '\n')
print('Evidence: ' + str(run_dir), flush=True)
# A requested control that did not run is not a pass.
ran = {item['case'] for item in metadata['results']}
missing = [case for case in cases if case not in ran]
sys.exit(0 if not missing and all(item['passed'] for item in metadata['results']) else 1)
