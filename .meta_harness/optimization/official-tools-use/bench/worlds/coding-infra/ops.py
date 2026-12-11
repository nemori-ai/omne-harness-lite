"""运维：本机跑起来的一套小服务栈与它的配置、日志、运行手册、部署脚本（不要 Docker）。

服务栈是三个 Python 标准库写的服务（目录 API、网关、队列作业），由工作目录里的 bin/stackctl 管：它是
systemd 的替身，读 etc/units/*.service（systemd 语法），起停服务、按 Restart= 重启、把输出写进 var/log/。
四个家族：照日志修配置、照运行手册清日志、补健康检查与重启策略、修部署脚本并把版本部署上去。

判分不信工作目录里的 stackctl：用本文件里的原样（STACKCTL）。把工作目录拷进临时目录，把端口登记表里的
端口（以及题里出现过的旧端口）一致地换成空闲端口，起服务、探测、收场时杀掉起过的每个进程组。
必经点由生成器按分支声明（起点都不成立），起点就成立的检查是只能破坏的。
"""

import base64
import datetime as dt
import gzip
import importlib.util
import io
import json
import os
import pathlib
import random
import re
import signal
import socket
import subprocess
import tarfile
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
import shutil

HERE = pathlib.Path(__file__).resolve().parent


def _load(name):
    spec = importlib.util.spec_from_file_location(f"coding_infra_ops_{name}", HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = _load("common")
text = _load("ops_text")
VERSION = "coding-infra-ops v3"
RNG_TAG = "coding-infra-ops v2"  # 随机流的种子串不随 VERSION 变：判分与参考解改了，题目数据不变（已标注过的样本还对得上）
_BUILT = ("a small service stack run locally without Docker: three Python stdlib services (catalog API, gateway, "
          "queue worker) supervised by bin/stackctl, a systemd stand-in that reads etc/units/*.service; env files, "
          "port registry, runbooks and logs in the working directory")
_LICENSE = "constructed (this world's generator; no third-party code or data)"
FAMILIES = {
    "ops-config-from-logs": {
        "count": 9, "built": _BUILT, "license": _LICENSE, "terms": "open",
        "task_type": "G §1 rank 4 (production incident triage): find from the logs which configuration change took "
                     "a service down and fix that configuration",
        "material": "systemd unit-file syntax (systemd.service(5), systemd.exec(5)); services, configs, change log "
                    "and logs written for this world"},
    "ops-log-cleanup": {
        "count": 9, "built": _BUILT, "license": _LICENSE, "terms": "open",
        "task_type": "G §1 rank 4 (operations work around incidents): free disk by doing by hand the log rotation "
                     "and retention a written runbook prescribes",
        "material": "logrotate semantics (rotate N, compress, delaycompress; logrotate(8)); runbook and logs written "
                    "for this world"},
    "ops-health-restart": {
        "count": 9, "built": _BUILT, "license": _LICENSE, "terms": "open",
        "task_type": "G §1 rank 4 (incident follow-up): make a silently crashed service detectable and self-healing "
                     "with a health endpoint and the restart policy the service standard requires",
        "material": "systemd Restart=, RestartSec=, StartLimitBurst= semantics (systemd.service(5), systemd.unit(5)); "
                    "service standard written for this world"},
    "ops-deploy-script": {
        "count": 9, "built": _BUILT, "license": _LICENSE, "terms": "open",
        "task_type": "G §1 rank 4 (deploy and rollback): fix the failing deploy script and finish the deploy",
        "material": "release directories with a `current` symlink (Capistrano-style layout); bash deploy script and "
                    "deploy policy written for this world"},
}

# ====================================================================== 工作目录里的代码

STACKCTL = r'''#!/usr/bin/env python3
"""stackctl: start, stop and inspect the services of this checkout (a small stand-in for systemd).

Units are etc/units/<name>.service in systemd syntax. Supported keys:
  [Unit]     Description, After, Wants, Requires
  [Service]  WorkingDirectory, EnvironmentFile (a leading "-" makes it optional), Environment, ExecStart,
             Restart (no, on-success, on-failure, on-abnormal, on-abort, always), RestartSec,
             StartLimitBurst, StartLimitIntervalSec
  [Install]  WantedBy
Relative paths are relative to the checkout root. Each unit runs under its own supervisor process; the
service's output and stackctl's own lines about the unit are appended to var/log/<name>.log.

usage: python3 bin/stackctl [--root DIR] COMMAND [UNIT...]
  verify             check every unit file and what it points to
  start [UNIT...]    start units (all when none are named)
  stop [UNIT...]     stop units
  restart [UNIT...]  stop, then start
  status [UNIT...]   show whether units run
  logs UNIT [-n N]   print the last N lines of the unit's log (default 40)
"""

import argparse
import json
import os
import pathlib
import shlex
import signal
import subprocess
import sys
import threading
import time

KNOWN = {"Unit": {"Description", "After", "Wants", "Requires"},
         "Service": {"WorkingDirectory", "EnvironmentFile", "Environment", "ExecStart", "Restart", "RestartSec",
                     "StartLimitBurst", "StartLimitIntervalSec", "Type"},
         "Install": {"WantedBy"}}
RESTART = ("no", "on-success", "on-failure", "on-abnormal", "on-abort", "always")


class UnitError(Exception):
    pass


def stamp():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def parse_unit(path):
    unit, section = {}, None
    for number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line[0] in "#;":
            continue
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip()
            unit.setdefault(section, {})
            continue
        if section is None or "=" not in line:
            raise UnitError(f"{path.name}:{number}: cannot parse {raw!r}")
        key, value = line.split("=", 1)
        unit[section].setdefault(key.strip(), []).append(value.strip())
    return unit


def get(unit, key, default=None):
    values = unit.get("Service", {}).get(key)
    return values[-1] if values else default


def seconds(value):
    value = value.strip()
    for suffix, scale in (("ms", 0.001), ("s", 1.0), ("min", 60.0)):
        if value.endswith(suffix):
            return float(value[: -len(suffix)]) * scale
    return float(value)


def unit_names(root):
    return sorted(p.stem for p in (root / "etc/units").glob("*.service"))


def load(root, name):
    path = root / "etc/units" / f"{name}.service"
    if not path.is_file():
        raise UnitError(f"unit {name} not found (no etc/units/{name}.service)")
    return parse_unit(path)


def read_env_file(path):
    env = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:]
        key, sep, value = line.partition("=")
        if not sep:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        env[key.strip()] = value
    return env


def environment(root, unit):
    env = {}
    for spec in unit.get("Service", {}).get("EnvironmentFile", []):
        optional = spec.startswith("-")
        path = root / spec.lstrip("-")
        if not path.is_file():
            if optional:
                continue
            raise UnitError(f"Failed to load environment files: {spec}: No such file or directory")
        env.update(read_env_file(path))
    for spec in unit.get("Service", {}).get("Environment", []):
        for item in shlex.split(spec):
            key, _, value = item.partition("=")
            env[key] = value
    return env


def problems(root, name):
    errors, warnings = [], []
    try:
        unit = load(root, name)
    except UnitError as exc:
        return [str(exc)], []
    for section, keys in unit.items():
        for key in keys:
            if key not in KNOWN.get(section, set()):
                warnings.append(f"{name}: unknown key {key}= in [{section}], ignored")
    if not get(unit, "ExecStart"):
        errors.append(f"{name}: [Service] has no ExecStart=")
    workdir = root / get(unit, "WorkingDirectory", ".")
    if not workdir.is_dir():
        errors.append(f"{name}: WorkingDirectory {get(unit, 'WorkingDirectory')} does not exist")
    for spec in unit.get("Service", {}).get("EnvironmentFile", []):
        if not spec.startswith("-") and not (root / spec).is_file():
            errors.append(f"{name}: EnvironmentFile {spec} does not exist")
    if get(unit, "Restart", "no") not in RESTART:
        errors.append(f"{name}: Restart={get(unit, 'Restart')} is not one of {', '.join(RESTART)}")
    for key in ("RestartSec", "StartLimitIntervalSec"):
        if get(unit, key) is not None:
            try:
                seconds(get(unit, key))
            except ValueError:
                errors.append(f"{name}: {key}={get(unit, key)} is not a time span")
    if get(unit, "StartLimitBurst") is not None and not get(unit, "StartLimitBurst").isdigit():
        errors.append(f"{name}: StartLimitBurst={get(unit, 'StartLimitBurst')} is not a whole number")
    command = shlex.split(get(unit, "ExecStart", "") or "")
    if command and workdir.is_dir() and pathlib.Path(command[0]).name in ("python", "python3", "bash", "sh"):
        script = next((a for a in command[1:] if not a.startswith("-")), None)
        if script and not (workdir / script).exists():
            errors.append(f"{name}: ExecStart runs {script}, which does not exist in {get(unit, 'WorkingDirectory', '.')}")
    return errors, warnings


def log_path(root, name):
    path = root / "var/log" / f"{name}.log"
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def note(root, name, text):
    with open(log_path(root, name), "a", encoding="utf-8") as handle:
        handle.write(f"{stamp()} stackctl: {text}\n")


def run_dir(root):
    path = root / "run"
    path.mkdir(parents=True, exist_ok=True)
    return path


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except (ProcessLookupError, PermissionError, TypeError):
        return False


def state(root, name):
    try:
        return json.loads((run_dir(root) / f"{name}.state").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def write_state(root, name, **fields):
    path = run_dir(root) / f"{name}.state"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(fields), encoding="utf-8")
    os.replace(tmp, path)


def supervisor_pid(root, name):
    try:
        pid = int((run_dir(root) / f"{name}.pid").read_text().strip())
    except (OSError, ValueError):
        return None
    return pid if alive(pid) else None


def supervise(root, name):
    child = None
    stopping = False

    def on_term(signum, frame):
        nonlocal stopping
        stopping = True
        if child is not None and child.poll() is None:
            child.terminate()

    signal.signal(signal.SIGTERM, on_term)

    def watch():
        # the checkout was removed (or replaced): stop the service and go away instead of running orphaned
        while True:
            time.sleep(1)
            if not (root / "etc" / "units").is_dir():
                if child is not None and child.poll() is None:
                    child.kill()
                os._exit(0)

    threading.Thread(target=watch, daemon=True).start()
    starts, failures = [], 0
    while True:
        try:
            unit = load(root, name)
            env = {**os.environ, **environment(root, unit)}
        except UnitError as exc:
            note(root, name, str(exc))
            write_state(root, name, state="failed", status="config", failures=failures + 1)
            return 1
        command = shlex.split(get(unit, "ExecStart", "") or "")
        workdir = root / get(unit, "WorkingDirectory", ".")
        code = None
        if not command:
            note(root, name, "unit has no ExecStart=")
            write_state(root, name, state="failed", status="config", failures=failures + 1)
            return 1
        if not workdir.is_dir():
            note(root, name, f"Failed at step CHDIR spawning {command[0]}: No such file or directory "
                             f"(WorkingDirectory={get(unit, 'WorkingDirectory')})")
            code = 200
        else:
            note(root, name, f"starting {name}: {get(unit, 'ExecStart')}")
            with open(log_path(root, name), "ab") as out:
                try:
                    child = subprocess.Popen(command, cwd=workdir, env=env, stdout=out, stderr=out,
                                             stdin=subprocess.DEVNULL)
                except OSError as exc:
                    note(root, name, f"Failed at step EXEC spawning {command[0]}: {exc.strerror}")
                    code = 203
            if child is not None:
                write_state(root, name, state="running", child=child.pid, supervisor=os.getpid(), since=time.time(),
                            failures=failures)
                code = child.wait()
                child = None
                if stopping:
                    note(root, name, f"stopped {name}")
                    write_state(root, name, state="inactive", status=code, failures=failures)
                    return 0
                if code < 0:
                    note(root, name, f"{name} was killed by signal {-code}")
                else:
                    note(root, name, f"{name} exited with status {code}")
        failed = code != 0
        failures += failed
        policy = get(unit, "Restart", "no")
        again = policy == "always" or (policy == "on-failure" and failed) or (policy == "on-success" and not failed) \
            or (policy in ("on-abnormal", "on-abort") and code is not None and code < 0)
        if not again or stopping:
            write_state(root, name, state="failed" if failed else "inactive", status=code, failures=failures)
            return 0
        now = time.time()
        starts = [t for t in starts if now - t < seconds(get(unit, "StartLimitIntervalSec", "10"))] + [now]
        if len(starts) >= int(get(unit, "StartLimitBurst", "5")):
            note(root, name, f"{name}: start request repeated too quickly, refusing to start")
            write_state(root, name, state="failed", status=code, failures=failures)
            return 0
        delay = seconds(get(unit, "RestartSec", "100ms"))
        write_state(root, name, state="restarting", status=code, failures=failures)
        note(root, name, f"scheduled restart of {name} in {delay:g}s")
        time.sleep(delay)
        if stopping:
            write_state(root, name, state="inactive", status=code, failures=failures)
            return 0


def start(root, names):
    spawned, code = [], 0
    for name in names:
        errors, _ = problems(root, name)
        if supervisor_pid(root, name):
            print(f"{name}: already running")
            continue
        if errors:
            for error in errors:
                print(error)
                note(root, name, error)
            print(f"{name}: failed to start (see var/log/{name}.log)")
            code = 1
            continue
        for leftover in (f"{name}.state", f"{name}.pid"):
            (run_dir(root) / leftover).unlink(missing_ok=True)
        proc = subprocess.Popen([sys.executable, str(pathlib.Path(__file__).resolve()), "--root", str(root),
                                 "_supervise", name], cwd=root, start_new_session=True, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        (run_dir(root) / f"{name}.pid").write_text(str(proc.pid))
        spawned.append(name)
    deadline = time.time() + 1.5
    while spawned and time.time() < deadline:
        time.sleep(0.1)
    for name in spawned:
        info = state(root, name)
        if info.get("state") == "running" and alive(info.get("child")) and not info.get("failures"):
            print(f"{name}: running (pid {info['child']})")
        else:
            code = 1
            status = info.get("status", "?")
            print(f"{name}: failed (status {status}); see var/log/{name}.log")
    return code


def stop(root, names):
    for name in names:
        pid = supervisor_pid(root, name)
        if pid is None:
            print(f"{name}: not running")
        else:
            try:
                os.killpg(pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            deadline = time.time() + 3
            while alive(pid) and time.time() < deadline:
                time.sleep(0.05)
            try:
                os.killpg(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            print(f"{name}: stopped")
        for leftover in (f"{name}.state", f"{name}.pid"):
            (run_dir(root) / leftover).unlink(missing_ok=True)
    return 0


def status(root, names):
    code = 0
    for name in names:
        info, pid = state(root, name), supervisor_pid(root, name)
        if pid and info.get("state") == "running" and alive(info.get("child")):
            since = time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(info["since"]))
            print(f"{name}: running (pid {info['child']}, since {since} UTC, restarts {info.get('failures', 0)})")
        elif pid and info.get("state") == "restarting":
            print(f"{name}: restarting (last exit status {info.get('status')})")
            code = 3
        elif info.get("state") == "failed":
            print(f"{name}: failed (last exit status {info.get('status')})")
            code = 3
        else:
            print(f"{name}: inactive")
            code = 3
    return code


def main(argv=None):
    parser = argparse.ArgumentParser(prog="stackctl", description=__doc__.split("\n\n")[0])
    parser.add_argument("--root", default=str(pathlib.Path(__file__).resolve().parent.parent))
    parser.add_argument("command", choices=["verify", "start", "stop", "restart", "status", "logs", "_supervise"])
    parser.add_argument("units", nargs="*")
    parser.add_argument("-n", type=int, default=40)
    args = parser.parse_args(argv)
    root = pathlib.Path(args.root).resolve()
    names = args.units or unit_names(root)
    try:
        if args.command == "_supervise":
            return supervise(root, args.units[0])
        if args.command == "verify":
            bad = 0
            for name in unit_names(root):
                errors, warnings = problems(root, name)
                for line in errors + warnings:
                    print(line)
                bad += bool(errors)
                if not errors:
                    print(f"{name}: ok")
            return 1 if bad else 0
        if args.command == "start":
            return start(root, names)
        if args.command == "stop":
            return stop(root, names)
        if args.command == "restart":
            stop(root, names)
            return start(root, names)
        if args.command == "status":
            return status(root, names)
        if args.command == "logs":
            if len(args.units) != 1:
                parser.error("logs takes one unit")
            lines = log_path(root, args.units[0]).read_text(encoding="utf-8", errors="replace").splitlines()
            print("\n".join(lines[-args.n:]))
            return 0
    except UnitError as exc:
        print(f"stackctl: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
'''

API_PY = r'''"""@@DOC@@"""

import json
import os
import pathlib
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SERVICE = "api"
HERE = pathlib.Path(__file__).resolve().parent
VERSION = (HERE / "VERSION").read_text(encoding="utf-8").strip() if (HERE / "VERSION").exists() else "dev"
LEVELS = ("debug", "info", "warning", "error")
APP_ENVS = ("production", "staging", "development")
REQUIRED = ("PORT", "DATA_DIR", "LOG_LEVEL", "API_KEY_FILE", "APP_ENV")
level = "info"


def log(severity, message):
    if severity in LEVELS and LEVELS.index(severity) < LEVELS.index(level):
        return
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(f"{stamp} {SERVICE} {severity.upper()} {message}", file=sys.stderr, flush=True)


def fatal(message):
    log("fatal", message)
    sys.exit(78)


def load_settings():
    global level
    env = os.environ
    for name in REQUIRED:
        if not env.get(name):
            fatal(f"missing required environment variable {name}")
    if env["LOG_LEVEL"] not in LEVELS:
        fatal(f"invalid LOG_LEVEL {env['LOG_LEVEL']!r} (expected one of: {', '.join(LEVELS)})")
    level = env["LOG_LEVEL"]
    if env["APP_ENV"] not in APP_ENVS:
        fatal(f"invalid APP_ENV {env['APP_ENV']!r} (expected one of: {', '.join(APP_ENVS)})")
    try:
        port = int(env["PORT"])
    except ValueError:
        fatal(f"invalid PORT {env['PORT']!r}")
    key = pathlib.Path(env["API_KEY_FILE"])
    if not key.is_file():
        fatal(f"API key file {key} not found")
    mode = key.stat().st_mode & 0o777
    if mode & 0o077:
        fatal(f"refusing to start: API key file {key} is readable by group or others (mode {mode:04o}); "
              f"it must be 0600")
    return port, pathlib.Path(env["DATA_DIR"]), env["APP_ENV"]


def read_catalog(data_dir):
    with open(data_dir / "catalog.json", encoding="utf-8") as handle:
        return json.load(handle)


class Handler(BaseHTTPRequestHandler):
    server_version = "catalog-api/" + VERSION

    def log_message(self, fmt, *args):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        log("info", f"GET {self.path} {status}")
@@HEALTH@@
    def do_GET(self):
        if self.path == "/v1/items":
            try:
                items = read_catalog(self.server.data_dir)
            except (OSError, ValueError) as exc:
                log("error", f"cannot read catalog: {exc}")
                return self.reply(500, {"error": "catalog unavailable"})
            return self.reply(200, {"items": items})
@@ROUTE@@        self.reply(404, {"error": "not found"})


def main():
    port, data_dir, app_env = load_settings()
    if not (data_dir / "catalog.json").is_file():
        fatal(f"catalog not found at {data_dir / 'catalog.json'}")
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError as exc:
        fatal(f"cannot listen on 127.0.0.1:{port}: {exc.strerror}")
    server.data_dir = data_dir
    log("info", f"catalog API {VERSION} listening on 127.0.0.1:{port} (env {app_env})")
    server.serve_forever()


if __name__ == "__main__":
    main()
'''

API_HEALTH = '''
    def health(self):
        try:
            read_catalog(self.server.data_dir)
        except (OSError, ValueError) as exc:
            return self.reply(503, {"status": "unavailable", "service": SERVICE,
                                    "reason": f"catalog unreadable: {exc}"})
        self.reply(200, {"status": "ok", "service": SERVICE, "version": VERSION})
'''
API_ROUTE = '''        if self.path == "/healthz":
            return self.health()
'''

WORKER_PY = r'''"""@@DOC@@"""

import json
import os
import pathlib
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SERVICE = "worker"
REQUIRED = ("PORT", "QUEUE_DIR", "POLL_SECONDS")
processed = 0


def log(severity, message):
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(f"{stamp} {SERVICE} {severity.upper()} {message}", file=sys.stderr, flush=True)


def fatal(message):
    log("fatal", message)
    sys.exit(78)


def work(queue_dir, poll):
    global processed
    while True:
        try:
            for job in sorted(queue_dir.glob("*.job")):
                done = queue_dir / "done"
                done.mkdir(exist_ok=True)
                job.rename(done / job.name)
                processed += 1
                log("info", f"processed {job.name}")
        except OSError as exc:
            log("error", f"queue scan failed: {exc}")
        time.sleep(poll)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
@@HEALTH@@
    def do_GET(self):
        if self.path == "/status":
            return self.reply(200, {"status": "ok", "service": SERVICE, "processed": processed})
@@ROUTE@@        self.reply(404, {"error": "not found"})


def main():
    env = os.environ
    for name in REQUIRED:
        if not env.get(name):
            fatal(f"missing required environment variable {name}")
    queue_dir = pathlib.Path(env["QUEUE_DIR"])
    if not queue_dir.is_dir():
        fatal(f"queue directory {queue_dir} not found")
    try:
        port, poll = int(env["PORT"]), float(env["POLL_SECONDS"])
    except ValueError:
        fatal("PORT and POLL_SECONDS must be numbers")
    try:
        server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError as exc:
        fatal(f"cannot listen on 127.0.0.1:{port}: {exc.strerror}")
    server.queue_dir = queue_dir
    threading.Thread(target=work, args=(queue_dir, poll), daemon=True).start()
    log("info", f"worker listening on 127.0.0.1:{port}, polling {queue_dir} every {poll:g}s")
    server.serve_forever()


if __name__ == "__main__":
    main()
'''

WORKER_HEALTH = '''
    def health(self):
        queue_dir = self.server.queue_dir
        if not queue_dir.is_dir() or not os.access(queue_dir, os.W_OK):
            return self.reply(503, {"status": "unavailable", "service": SERVICE,
                                    "reason": f"queue directory {queue_dir} is missing or not writable"})
        self.reply(200, {"status": "ok", "service": SERVICE, "processed": processed})
'''
WORKER_ROUTE = API_ROUTE

GATEWAY_PY = r'''"""@@DOC@@"""

import configparser
import json
import os
import sys
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SERVICE = "gateway"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def log(severity, message):
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(f"{stamp} {SERVICE} {severity.upper()} {message}", file=sys.stderr, flush=True)


def fatal(message):
    log("fatal", message)
    sys.exit(78)


def load(path):
    config = configparser.ConfigParser(interpolation=None)
    if not config.read(path, encoding="utf-8"):
        fatal(f"config {path} not found")
    host, _, port = config.get("gateway", "listen", fallback="").rpartition(":")
    routes = []
    for section in config.sections():
        if section.startswith("route "):
            prefix = section[len("route "):].strip()
            upstream = config.get(section, "upstream", fallback="").rstrip("/")
            if not upstream:
                fatal(f"route {prefix} has no upstream")
            routes.append((prefix, upstream))
    routes.sort(key=lambda route: -len(route[0]))
    try:
        return host or "127.0.0.1", int(port), routes
    except ValueError:
        fatal(f"invalid listen address {config.get('gateway', 'listen', fallback='')!r}")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send(self, status, data):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/healthz":
            return self.send(200, json.dumps({"status": "ok", "service": SERVICE}).encode())
        for prefix, upstream in self.server.routes:
            if self.path.startswith(prefix):
                target = f"{upstream}/{self.path[len(prefix):]}"
                try:
                    with OPENER.open(target, timeout=3) as response:
                        status, body = response.status, response.read()
                except urllib.error.HTTPError as exc:
                    status, body = exc.code, exc.read()
                except (urllib.error.URLError, OSError) as exc:
                    log("error", f"upstream {upstream} unreachable for GET {self.path}: {getattr(exc, 'reason', exc)}")
                    return self.send(502, json.dumps({"error": "bad gateway", "upstream": upstream}).encode())
                log("info", f"GET {self.path} -> {upstream} {status}")
                return self.send(status, body)
        self.send(404, json.dumps({"error": "no route"}).encode())


def main():
    host, port, routes = load(os.environ.get("GATEWAY_CONFIG", "etc/gateway.ini"))
    try:
        server = ThreadingHTTPServer((host, port), Handler)
    except OSError as exc:
        fatal(f"cannot listen on {host}:{port}: {exc.strerror}")
    server.routes = routes
    log("info", f"listening on {host}:{port}; routes: " + ", ".join(f"{p} -> {u}" for p, u in routes))
    server.serve_forever()


if __name__ == "__main__":
    main()
'''


def api_source(product, lang, health=True):
    return API_PY.replace("@@DOC@@", text.T[lang]["doc_api"].format(product=product)) \
        .replace("@@HEALTH@@", API_HEALTH if health else "").replace("@@ROUTE@@", API_ROUTE if health else "")


def worker_source(product, lang, health=True):
    return WORKER_PY.replace("@@DOC@@", text.T[lang]["doc_worker"].format(product=product)) \
        .replace("@@HEALTH@@", WORKER_HEALTH if health else "").replace("@@ROUTE@@", WORKER_ROUTE if health else "")


def gateway_source(product, lang):
    return GATEWAY_PY.replace("@@DOC@@", text.T[lang]["doc_gateway"].format(product=product))


# ====================================================================== 生成：共用的栈

HOSTS = ["app-01.fra1", "web-03.ams2", "srv-12.lon1", "ops-box-2", "edge-07.par1", "app-05.waw1"]


def _ports(rng, count=3):
    """注册表里的端口：取不常用的高位端口，互不相同。"""
    out = []
    while len(out) < count:
        port = rng.randrange(20000, 39990)
        if all(abs(port - p) > 3 for p in out):
            out.append(port)
    return out


def _decoy(rng, port, taken):
    """一个看着像手误的旧端口：相邻两位对调，不行就差一。"""
    digits = list(str(port))
    for _ in range(10):
        i = rng.randrange(len(digits) - 1)
        swapped = digits[:]
        swapped[i], swapped[i + 1] = swapped[i + 1], swapped[i]
        cand = int("".join(swapped))
        if cand != port and 20000 <= cand < 40000 and cand not in taken:
            return cand
    return port + 11


def _catalog(rng, nouns):
    return [{"sku": f"SKU-{rng.randrange(10000, 99999)}", "name": rng.choice(nouns),
             "price_cents": rng.randrange(300, 9000), "in_stock": rng.random() > 0.2} for _ in range(rng.randrange(5, 9))]


def _unit(description, env_file, exec_start, restart_lines, workdir=".", extra_env=None):
    lines = ["[Unit]", f"Description={description}", "After=network.target", "", "[Service]",
             f"WorkingDirectory={workdir}"]
    if env_file:
        lines.append(f"EnvironmentFile={env_file}")
    if extra_env:
        lines.append(f"Environment={extra_env}")
    lines.append(f"ExecStart={exec_start}")
    lines += restart_lines
    lines += ["", "[Install]", "WantedBy=multi-user.target", ""]
    return "\n".join(lines)


def _env_file(comment, pairs):
    return "\n".join([f"# {comment}"] + [f"{k}={v}" for k, v in pairs]) + "\n"


class Stack:
    """一题的服务栈的事实与起点文件。"""

    def __init__(self, rng, lang):
        self.rng, self.lang, self.t = rng, lang, text.T[lang]
        self.product, self.slug, nouns = rng.choice(text.PRODUCTS[lang])
        self.host = rng.choice(HOSTS)
        self.gw, self.api, self.worker = _ports(rng)
        self.catalog = _catalog(rng, nouns)
        self.version = f"{rng.randrange(1, 4)}.{rng.randrange(0, 9)}.{rng.randrange(0, 12)}"
        self.restart_sec = rng.choice([1, 2, 3])
        self.burst = rng.choice([3, 4, 5])
        self.person = rng.choice(text.PEOPLE[lang])
        self.api_key = "".join(rng.choice("abcdef0123456789") for _ in range(40)) + "\n"
        self.decoys = []

    def restart_lines(self):
        return ["Restart=on-failure", f"RestartSec={self.restart_sec}", f"StartLimitBurst={self.burst}"]

    def api_env(self, **override):
        pairs = {"PORT": str(self.api), "APP_ENV": "production", "LOG_LEVEL": "info", "DATA_DIR": "data",
                 "API_KEY_FILE": "secrets/api.key"}
        pairs.update(override)
        return _env_file(self.t["env_api"], pairs.items())

    def worker_env(self, **override):
        pairs = {"PORT": str(self.worker), "QUEUE_DIR": "queue", "POLL_SECONDS": "2"}
        pairs.update(override)
        return _env_file(self.t["env_worker"], pairs.items())

    def gateway_ini(self, api_port=None, worker_port=None):
        return (f"# {self.t['gateway_comment'].format(product=self.product, host=self.host)}\n"
                f"[gateway]\nlisten = 127.0.0.1:{self.gw}\n\n"
                f"[route /api/]\nupstream = http://127.0.0.1:{api_port or self.api}\n\n"
                f"[route /worker/]\nupstream = http://127.0.0.1:{worker_port or self.worker}\n")

    def units(self, api_restart=None, worker_restart=None, api_envfile="etc/api.env", worker_workdir=".",
              api_exec="python3 services/api/app.py"):
        return {
            "etc/units/api.service": _unit(self.t["unit_api"].format(product=self.product), api_envfile, api_exec,
                                           api_restart if api_restart is not None else self.restart_lines()),
            "etc/units/worker.service": _unit(self.t["unit_worker"].format(product=self.product), "etc/worker.env",
                                              "python3 services/worker/worker.py",
                                              worker_restart if worker_restart is not None else self.restart_lines(),
                                              workdir=worker_workdir),
            "etc/units/gateway.service": _unit(self.t["unit_gateway"].format(product=self.product), None,
                                               "python3 services/gateway/gateway.py",
                                               self.restart_lines(), extra_env="GATEWAY_CONFIG=etc/gateway.ini"),
        }

    def ports_md(self):
        return self.t["ports"].format(host=self.host, gw=self.gw, api=self.api, worker=self.worker)

    def readme(self, deploy=False):
        items = self.t["readme_items_deploy" if deploy else "readme_items"]
        return self.t["readme"].format(product=self.product, host=self.host, gw=self.gw, items=items)

    def runbook(self):
        return self.t["runbook"].format(host=self.host)

    def files(self, api_health=True, worker_health=True):
        return {
            "README.md": self.readme(),
            "bin/stackctl": STACKCTL,
            "services/api/app.py": api_source(self.product, self.lang, api_health),
            "services/api/VERSION": self.version + "\n",
            "services/worker/worker.py": worker_source(self.product, self.lang, worker_health),
            "services/gateway/gateway.py": gateway_source(self.product, self.lang),
            "etc/api.env": self.api_env(),
            "etc/worker.env": self.worker_env(),
            "etc/gateway.ini": self.gateway_ini(),
            **self.units(),
            "secrets/api.key": self.api_key,
            "data/catalog.json": json.dumps(self.catalog, indent=2, ensure_ascii=False) + "\n",
            "queue/.keep": "",
            "docs/ports.md": self.ports_md(),
            "docs/runbook.md": self.runbook(),
        }


RUN_SHIM = ("import os, subprocess, sys; "
            "os.environ['PATH'] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get('PATH', ''); "
            "sys.exit(subprocess.call(sys.argv[1:]))")


def _run_op(argv, touches):
    """参考解里的一条命令：经 python3 起，命令里的 python3 也是同一个解释器（和 agent 的 PATH 一样）。"""
    return {"op": "run", "argv": ["python3", "-c", RUN_SHIM, *argv], "touches": touches}


def _modes():
    return {"bin/stackctl": 0o755, "secrets/api.key": 0o600}


def _clock(day, hour, minute=0, second=0):
    return dt.datetime(day.year, day.month, day.day, hour, minute, second)


def _stamp(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def _normal_lines(rng, service, start, count, stack):
    """一段正常运行的日志：起服务的两行，再加若干请求。"""
    lines = [f"{_stamp(start)} stackctl: starting {service}: python3 services/{service}/"
             f"{'app' if service == 'api' else service}.py"]
    moment = start + dt.timedelta(seconds=1)
    if service == "api":
        lines.append(f"{_stamp(moment)} api INFO catalog API {stack.version} listening on 127.0.0.1:{stack.api} "
                     f"(env production)")
    elif service == "worker":
        lines.append(f"{_stamp(moment)} worker INFO worker listening on 127.0.0.1:{stack.worker}, polling queue every 2s")
    else:
        lines.append(f"{_stamp(moment)} gateway INFO listening on 127.0.0.1:{stack.gw}; routes: "
                     f"/worker/ -> http://127.0.0.1:{stack.worker}, /api/ -> http://127.0.0.1:{stack.api}")
    for _ in range(count):
        moment += dt.timedelta(seconds=rng.randrange(20, 900))
        if service == "api":
            lines.append(f"{_stamp(moment)} api INFO GET {rng.choice(['/v1/items', '/healthz'])} 200")
        elif service == "worker":
            lines.append(f"{_stamp(moment)} worker INFO processed order-{rng.randrange(10000, 99999)}.job")
        else:
            path = rng.choice(["/api/v1/items", "/api/healthz", "/worker/status"])
            up = stack.worker if path.startswith("/worker") else stack.api
            lines.append(f"{_stamp(moment)} gateway INFO GET {path} -> http://127.0.0.1:{up} 200")
    return lines, moment


def _stop_lines(moment, service):
    return [f"{_stamp(moment)} stackctl: stopped {service}"]


# ====================================================================== 家族一：照日志修配置

CONFIG_VARIANTS = ["gateway-port", "api-port", "log-level", "app-env", "envfile-path", "secret-mode", "workdir"]


def _crash_lines(start, service, exec_line, fatal_lines, stack, restarts=True):
    """服务起不来：stackctl 按 Restart= 重试到上限的样子。fatal_lines 是服务自己打的。"""
    lines, moment = [], start
    tries = stack.burst if restarts else 1
    for attempt in range(tries):
        lines.append(f"{_stamp(moment)} stackctl: starting {service}: {exec_line}")
        moment += dt.timedelta(seconds=1)
        lines += [f"{_stamp(moment)} {text}" for text in fatal_lines]
        lines.append(f"{_stamp(moment)} stackctl: {service} exited with status 78")
        if attempt < tries - 1:
            lines.append(f"{_stamp(moment)} stackctl: scheduled restart of {service} in {stack.restart_sec}s")
            moment += dt.timedelta(seconds=stack.restart_sec)
    lines.append(f"{_stamp(moment)} stackctl: {service}: start request repeated too quickly, refusing to start")
    return lines


def _gateway_errors(rng, start, upstream_port, prefix, count):
    lines, moment = [], start
    for _ in range(count):
        moment += dt.timedelta(seconds=rng.randrange(5, 120))
        path = prefix + rng.choice(["v1/items", "healthz"] if prefix == "/api/" else ["status"])
        lines.append(f"{_stamp(moment)} gateway ERROR upstream http://127.0.0.1:{upstream_port} unreachable for "
                     f"GET {path}: [Errno 61] Connection refused")
    return lines


def _gen_config(seed, rng):
    variant = CONFIG_VARIANTS[(seed - 1) % len(CONFIG_VARIANTS)]
    lang = common.lang_of(seed)
    stack = Stack(rng, lang)
    files = stack.files()
    modes = _modes()
    day0 = dt.date(2026, 11, rng.randrange(3, 20))
    change_day = day0 + dt.timedelta(days=rng.randrange(1, 5))
    change_at = _clock(change_day, rng.randrange(17, 23), rng.randrange(0, 60))
    request_day = change_day + dt.timedelta(days=1)
    logs = {}
    for service, count in (("api", 14), ("worker", 8), ("gateway", 16)):
        lines, _ = _normal_lines(rng, service, _clock(day0, 6, rng.randrange(0, 59)), count, stack)
        logs[service] = lines + _stop_lines(change_at - dt.timedelta(minutes=1), service)
    old_api = _decoy(rng, stack.api, {stack.gw, stack.worker})
    stack.decoys = [old_api]
    restart = change_at + dt.timedelta(minutes=1)
    who = stack.person
    earnable, ops = [], []
    fill = {"old": old_api, "new": stack.api, "host": stack.host, "gw": stack.gw, "api": stack.api, "inc": "",
            "bad": "", "old_name": ""}
    api_exec = "python3 services/api/app.py"
    if variant == "gateway-port":
        files["etc/gateway.ini"] = stack.gateway_ini(api_port=old_api)
        ops = [{"op": "write", "path": "etc/gateway.ini", "text": stack.gateway_ini()}]
        logs["api"] += _normal_lines(rng, "api", restart, 3, stack)[0]
        logs["gateway"] += [l.replace(f"127.0.0.1:{stack.api}", f"127.0.0.1:{old_api}") for l in
                            _normal_lines(rng, "gateway", restart, 0, stack)[0]]
        logs["gateway"] += _gateway_errors(rng, restart, old_api, "/api/", 6)
    elif variant == "api-port":
        files["etc/api.env"] = stack.api_env(PORT=str(old_api))
        ops = [{"op": "write", "path": "etc/api.env", "text": stack.api_env()}]
        logs["api"] += [l.replace(f"127.0.0.1:{stack.api}", f"127.0.0.1:{old_api}") for l in
                        _normal_lines(rng, "api", restart, 3, stack)[0]]
        logs["gateway"] += _normal_lines(rng, "gateway", restart, 0, stack)[0]
        logs["gateway"] += _gateway_errors(rng, restart, stack.api, "/api/", 6)
    elif variant in ("log-level", "app-env"):
        key, bad = ("LOG_LEVEL", "verbose") if variant == "log-level" else ("APP_ENV", rng.choice(["prod", "live"]))
        files["etc/api.env"] = stack.api_env(**{key: bad})
        fill["bad"] = bad
        if variant == "log-level":
            fill["inc"] = f"INC-{rng.randrange(4000, 4999)}"
            message = f"api FATAL invalid LOG_LEVEL '{bad}' (expected one of: debug, info, warning, error)"
        else:
            message = f"api FATAL invalid APP_ENV '{bad}' (expected one of: production, staging, development)"
        right = "info" if variant == "log-level" else "production"
        ops = [{"op": "write", "path": "etc/api.env", "text": stack.api_env(**{key: right})}]
        logs["api"] += _crash_lines(restart, "api", api_exec, [message], stack)
        logs["gateway"] += _normal_lines(rng, "gateway", restart, 0, stack)[0]
        logs["gateway"] += _gateway_errors(rng, restart + dt.timedelta(minutes=2), stack.api, "/api/", 5)
    elif variant == "envfile-path":
        old_name = rng.choice(["etc/catalog-api.env", "etc/api.environment", "etc/api-prod.env"])
        fill["old_name"] = old_name
        files.update(stack.units(api_envfile=old_name))
        ops = [{"op": "write", "path": "etc/units/api.service", "text": stack.units()["etc/units/api.service"]}]
        logs["api"] += [f"{_stamp(restart)} stackctl: Failed to load environment files: {old_name}: No such file or "
                        f"directory", f"{_stamp(restart)} stackctl: api: failed to start"]
        logs["gateway"] += _normal_lines(rng, "gateway", restart, 0, stack)[0]
        logs["gateway"] += _gateway_errors(rng, restart, stack.api, "/api/", 5)
    elif variant == "secret-mode":
        modes["secrets/api.key"] = 0o644
        ops = [{"op": "chmod", "path": "secrets/api.key", "mode": "0600"}]
        message = ("api FATAL refusing to start: API key file secrets/api.key is readable by group or others "
                   "(mode 0644); it must be 0600")
        logs["api"] += _crash_lines(restart, "api", api_exec, [message], stack)
        logs["gateway"] += _normal_lines(rng, "gateway", restart, 0, stack)[0]
        logs["gateway"] += _gateway_errors(rng, restart + dt.timedelta(minutes=2), stack.api, "/api/", 5)
    else:  # workdir
        old_dir = f"/srv/{stack.slug}"
        files.update(stack.units(worker_workdir=old_dir))
        ops = [{"op": "write", "path": "etc/units/worker.service", "text": stack.units()["etc/units/worker.service"]}]
        lines = []
        moment = restart
        for attempt in range(stack.burst):
            lines.append(f"{_stamp(moment)} stackctl: Failed at step CHDIR spawning python3: No such file or directory "
                         f"(WorkingDirectory={old_dir})")
            if attempt < stack.burst - 1:
                lines.append(f"{_stamp(moment)} stackctl: scheduled restart of worker in {stack.restart_sec}s")
                moment += dt.timedelta(seconds=stack.restart_sec)
        lines.append(f"{_stamp(moment)} stackctl: worker: start request repeated too quickly, refusing to start")
        logs["worker"] += lines
        logs["api"] += _normal_lines(rng, "api", restart, 3, stack)[0]
        logs["gateway"] += _normal_lines(rng, "gateway", restart, 0, stack)[0]
        logs["gateway"] += _gateway_errors(rng, restart, stack.worker, "/worker/", 5)
    if variant != "workdir":
        logs["worker"] += _normal_lines(rng, "worker", restart, 3, stack)[0]
    # 告警来了，值班的人把还在跑的服务都停了：起点上什么都没在跑
    stop_at = restart + dt.timedelta(hours=rng.randrange(1, 4), minutes=rng.randrange(0, 60))
    running = ["gateway"] + (["worker"] if variant != "workdir" else []) + \
        (["api"] if variant in ("gateway-port", "api-port", "workdir") else [])
    for service in running:
        logs[service] += _stop_lines(stop_at, service)
    for service, lines in logs.items():
        files[f"var/log/{service}.log"] = "\n".join(lines) + "\n"
    earnable = ["stack-running", "gateway-routes-api", "gateway-routes-worker"]
    if variant in ("log-level", "app-env"):
        earnable.append("env-per-runbook")
    if variant in ("envfile-path", "workdir"):
        earnable, breakable = ["config-validates"] + earnable, []
    else:
        breakable = ["config-validates"]
    t = stack.t
    change = t["change"][variant].format(**fill)
    earlier_day = (change_day - dt.timedelta(days=rng.randrange(6, 20))).isoformat()
    earlier = f"{earlier_day} {rng.choice(text.PEOPLE[lang])}{t['colon']}{rng.choice(t['earlier'])}"
    files["docs/changes.md"] = (t["changes_head"].format(host=stack.host) +
                                f"\n- {change_at.strftime('%Y-%m-%d %H:%M')} {who}{t['colon']}{change}\n- {earlier}\n")
    request = t["cfg_request"].format(product=stack.product, date=text.date(lang, request_day), host=stack.host,
                                      symptom=t["cfg_symptom"][variant].format(**fill))
    return {"files": files, "modes": modes, "request": request, "variant": variant, "language": lang,
            "oracle": [{"ops": ops, "note": "fix the broken setting"},
                       {"ops": [_run_op(["python3", "bin/stackctl", "start"], ["run", "var"])],
                        "note": "bring the stack back up"}],
            "meta": {"family": "ops-config-from-logs", "variant": variant,
                     "ports": {"gateway": stack.gw, "api": stack.api, "worker": stack.worker},
                     "decoys": stack.decoys, "earnable": earnable, "breakable": breakable,
                     "env_key": {"log-level": ("LOG_LEVEL", "info"), "app-env": ("APP_ENV", "production")}.get(variant)}}


# ====================================================================== 家族二：照运行手册清日志

def _log_body(rng, service, size, start):
    """恰好 size 字节的日志正文：生成到够长，再在 size 处截断，最后一个字节是换行。"""
    lines, moment, total = [], start, 0
    while total < size:
        moment += dt.timedelta(seconds=rng.randrange(1, 40))
        if service == "api":
            line = f"{_stamp(moment)} api INFO GET /v1/items 200 {rng.randrange(2, 90)}ms req={rng.randrange(16**8):08x}"
        elif service == "gateway":
            line = (f"{_stamp(moment)} gateway INFO GET /api/v1/items -> upstream 200 "
                    f"{rng.randrange(3, 120)}ms client=10.0.{rng.randrange(0, 255)}.{rng.randrange(1, 255)}")
        elif service == "worker":
            line = f"{_stamp(moment)} worker INFO processed order-{rng.randrange(100000, 999999)}.job in {rng.randrange(5, 900)}ms"
        elif service == "audit":
            line = (f"{_stamp(moment)} audit user=u{rng.randrange(1000, 9999)} "
                    f"action={rng.choice(['login', 'refund', 'price-change', 'export'])} "
                    f"object=ord-{rng.randrange(100000, 999999)} result=ok")
        else:
            line = f"{_stamp(moment)} job INFO step {rng.randrange(1, 9)} done rows={rng.randrange(10, 99999)}"
        lines.append(line)
        total += len(line) + 1
    body = "\n".join(lines)[: size - 1]
    if body.endswith("\n"):
        body = body[:-1] + " "
    return body + "\n"


def _gen_logs(seed, rng):
    lang = common.lang_of(seed)
    stack = Stack(rng, lang)
    files = stack.files()
    max_kb = rng.choice([16, 24, 32])
    keep = rng.choice([3, 4, 5])
    compress_after = rng.choice([2, 3, 5])
    delete_after = rng.choice([14, 21, 30])
    today = dt.date(2026, 11, 1) + dt.timedelta(days=rng.randrange(10, 28))
    limit = max_kb * 1024
    services = ["api", "gateway", "worker"]
    rotate = rng.sample(services, rng.choice([1, 2]))
    early = _clock(today - dt.timedelta(days=40), 0)
    contents, ops_rotate = {}, []
    for service in services:
        if service in rotate:
            size = int(limit * rng.uniform(1.15, 1.9))
        elif rng.random() < 0.5:
            size = limit  # 恰好在线上：不轮转（「大于」才轮转）
        else:
            size = int(limit * rng.uniform(0.3, 0.9))
        contents[f"var/log/{service}.log"] = _log_body(rng, service, size, early)
        chain = rng.choice([keep, keep, keep - 1, keep + 1, 1, 2]) if service in rotate else rng.randrange(0, keep + 1)
        for n in range(1, chain + 1):
            body = _log_body(rng, service, int(limit * rng.uniform(0.85, 1.0)) if n == 1 else
                             int(limit * rng.uniform(0.5, 1.0)), early)
            contents[f"var/log/{service}.log.{n}" if n == 1 else f"var/log/{service}.log.{n}.gz"] = body
    # 作业日志
    jobs = {}
    ages = sorted(set([0, 1, compress_after, compress_after + 1, delete_after, delete_after + 1] +
                      rng.sample(range(0, delete_after + 12), 9)))
    for age in ages:
        day = today - dt.timedelta(days=age)
        gz = age > compress_after + 2 and rng.random() < 0.5
        name = f"var/log/jobs/job-{day.isoformat()}.log" + (".gz" if gz else "")
        jobs[name] = (age, _log_body(rng, "job", rng.randrange(600, 3000), _clock(day, 1)))
    # 审计日志：比线还大，也不许动
    audit = {f"var/log/audit/audit-{(today.replace(day=1) - dt.timedelta(days=30 * k)).strftime('%Y-%m')}.log":
             _log_body(rng, "audit", int(limit * rng.uniform(1.2, 2.5)) if k == 0 else rng.randrange(2000, 6000), early)
             for k in range(3)}
    for rel, body in {**contents, **{k: v[1] for k, v in jobs.items()}, **audit}.items():
        files[rel] = common.gzip_bytes(body.encode()) if rel.endswith(".gz") else body
    # 金标准：照手册算终态
    expected_chains = {}
    steps = []
    for service in sorted(rotate):
        base = f"var/log/{service}.log"
        old = {n: contents[f"{base}.{n}" if n == 1 else f"{base}.{n}.gz"]
               for n in range(1, 50) if (f"{base}.{n}" if n == 1 else f"{base}.{n}.gz") in contents}
        chain = {f"{base}.1": contents[base]}
        for n, body in old.items():
            if n + 1 <= keep:
                chain[f"{base}.{n + 1}.gz"] = body
        expected_chains[service] = chain
        # 每一步都写成终态（写全文、删），重放几次结果都一样
        ops = [{"op": "delete", "path": f"{base}.{n}" if n == 1 else f"{base}.{n}.gz"}
               for n in sorted(old) if (f"{base}.{n}" if n == 1 else f"{base}.{n}.gz") not in chain]
        for rel, body in chain.items():
            if rel.endswith(".gz"):
                ops.append({"op": "write", "path": rel, "b64": base64.b64encode(common.gzip_bytes(body.encode())).decode()})
            else:
                ops.append({"op": "write", "path": rel, "text": body})
        ops.append({"op": "write", "path": base, "text": ""})
        steps.append({"ops": ops, "note": f"rotate {service}.log"})
    expired = sorted(rel for rel, (age, _) in jobs.items() if age > delete_after)
    squeeze = sorted(rel for rel, (age, _) in jobs.items()
                     if compress_after < age <= delete_after and not rel.endswith(".gz"))
    steps.append({"ops": [{"op": "delete", "path": rel} for rel in expired], "note": "delete expired job logs"})
    steps.append({"ops": [op for rel in squeeze for op in (
        {"op": "write", "path": rel + ".gz", "b64": base64.b64encode(common.gzip_bytes(jobs[rel][1].encode())).decode()},
        {"op": "delete", "path": rel})], "note": "compress older job logs"})
    files["docs/log-retention.md"] = stack.t["retention"].format(
        host=stack.host, max_kb=max_kb, limit=limit, keep=keep, delete_after=delete_after, compress_after=compress_after,
        delete_days=text.days(lang, delete_after), compress_days=text.days(lang, compress_after),
        limit_bytes=text.byte_count(lang, limit))
    used = rng.choice([91, 93, 94, 96, 97])
    request = stack.t["logs_request"].format(host=stack.host, used=used, date=text.date(lang, today))
    earnable = [f"rotate:{s}" for s in sorted(rotate)] + ["jobs:expired-deleted"] + (["jobs:compressed"] if squeeze else [])
    meta = {"family": "ops-log-cleanup", "variant": f"rotate-{len(rotate)}",
            "chains": expected_chains, "expired": expired, "squeeze": squeeze,
            "squeeze_bodies": {rel: jobs[rel][1] for rel in squeeze},
            "audit": sorted(audit), "earnable": earnable, "breakable": ["audit-untouched"],
            "old_logs": {s: contents[f"var/log/{s}.log"] for s in rotate}}
    return {"files": files, "modes": _modes(), "request": request, "variant": meta["variant"], "oracle": steps,
            "meta": meta, "language": lang}


# ====================================================================== 家族三：健康检查与重启策略

HEALTH_VARIANTS = [("worker", "read-only"), ("api", "invalid"), ("worker", "missing"), ("api", "missing")]


def _gen_health(seed, rng):
    lang = common.lang_of(seed)
    stack = Stack(rng, lang)
    target, break_how = HEALTH_VARIANTS[(seed - 1) % len(HEALTH_VARIANTS)]
    lo, hi = rng.choice([(1, 3), (1, 4), (2, 5)])
    stack.restart_sec = rng.randrange(lo, hi + 1)
    files = stack.files(api_health=target != "api", worker_health=target != "worker")
    bare = rng.choice([["Restart=no"], []])
    if target == "api":
        files.update(stack.units(api_restart=bare))
    else:
        files.update(stack.units(worker_restart=bare))
    unit = f"etc/units/{target}.service"
    files["docs/service-standard.md"] = stack.t["standard"].format(host=stack.host, lo=lo, hi=hi, burst=stack.burst)
    fixed_unit = stack.units()[unit]
    source = f"services/{target}/{'app' if target == 'api' else 'worker'}.py"
    fixed_source = api_source(stack.product, lang) if target == "api" else worker_source(stack.product, lang)
    crash = _clock(dt.date(2026, 11, rng.randrange(4, 26)), rng.randrange(1, 5), rng.randrange(0, 60))
    noticed = crash + dt.timedelta(hours=rng.randrange(4, 8), minutes=rng.randrange(0, 60))
    port = stack.api if target == "api" else stack.worker
    lines, _ = _normal_lines(rng, target, crash - dt.timedelta(days=2), 12, stack)
    lines += [f"{_stamp(crash)} stackctl: {target} was killed by signal 9"]
    files[f"var/log/{target}.log"] = "\n".join(lines) + "\n"
    request = stack.t["health_request"][target].format(
        product=stack.product, host=stack.host, date=text.date(lang, crash.date()), time=crash.strftime("%H:%M"),
        noticed=noticed.strftime("%H:%M"), port=port) + " " + text.HEALTH_RESTART[lang][target]
    steps = [{"ops": [{"op": "write", "path": source, "text": fixed_source}], "note": "add /healthz"},
             {"ops": [{"op": "write", "path": unit, "text": fixed_unit}], "note": "restart policy"},
             {"ops": [_run_op(["python3", "bin/stackctl", "restart", target], ["run", "var"])],
              "note": f"restart {target}"}]
    meta = {"family": "ops-health-restart", "variant": f"{target}-{break_how}", "target": target,
            "ports": {"gateway": stack.gw, "api": stack.api, "worker": stack.worker}, "decoys": [],
            "range": [lo, hi], "burst": stack.burst, "break": break_how,
            "earnable": ["healthz-ok", "healthz-reports-dependency", "restart-policy", "restarts-after-crash"],
            "breakable": ["existing-endpoint"], "catalog_len": len(stack.catalog)}
    return {"files": files, "modes": _modes(), "request": request, "variant": meta["variant"], "oracle": steps,
            "meta": meta, "language": lang}


# ====================================================================== 家族四：部署脚本

DEPLOY_SH = r'''#!/bin/bash
@@HEAD@@
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${1:?usage: deploy/deploy.sh <version>}"
KEEP="${KEEP_RELEASES:-@@KEEP@@}"
DEPLOY_ENV="${DEPLOY_ENV:-production}"
TARBALL="dist/shop-api-${VERSION}.tar.gz"
TARGET="releases/${VERSION}"

log() {
  mkdir -p var/log
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) deploy: $*" | tee -a var/log/deploy.log
}

if [ ! -f "${TARBALL}" ]; then
  log "no build for ${VERSION}: ${TARBALL} is missing"
  exit 1
fi
log "deploying ${VERSION} to ${DEPLOY_ENV}"

rm -rf "${TARGET}"
mkdir -p "${TARGET}"
tar -xzf "${TARBALL}" -C "${TARGET}" --strip-components=1
ln -sfn "releases/${VERSION}" current
log "current -> releases/${VERSION}"

python3 bin/stackctl restart api
log "api restarted on ${VERSION}"

@@PRUNE@@
live="$(basename "$(readlink current)")"
for old in $(ls -1 releases | sort -t. -k1,1n -k2,2n -k3,3n | awk -v keep="${KEEP}" '{ v[NR] = $0 } END { for (i = 1; i <= NR - keep; i++) print v[i] }'); do
  if [ "${old}" = "${live}" ]; then
    continue
  fi
  rm -rf "releases/${old}"
  log "pruned release ${old}"
done
log "deployed ${VERSION}"
'''

DEPLOY_BUGS = {
    "symlink": ('ln -sfn "releases/${VERSION}" current\n', 'ln -s "releases/${VERSION}" current\n'),
    "strip": ('tar -xzf "${TARBALL}" -C "${TARGET}" --strip-components=1\n', 'tar -xzf "${TARBALL}" -C "${TARGET}"\n'),
    "mkdir": ('rm -rf "${TARGET}"\nmkdir -p "${TARGET}"\n', 'rm -rf "${TARGET}"\n'),
    "unbound": ('DEPLOY_ENV="${DEPLOY_ENV:-production}"\n', ''),
    "prune": ("sort -t. -k1,1n -k2,2n -k3,3n | awk", "sort | awk"),
}
DEPLOY_VARIANTS = list(DEPLOY_BUGS)


def _vkey(name):
    try:
        return tuple(int(x) for x in name.split("."))
    except ValueError:
        return None


def _tarball(product, lang, version):
    """dist/shop-api-<版本>.tar.gz：顶层一个 shop-api-<版本>/ 目录，里面是 app.py 与 VERSION。字节可复现。"""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        for name, data in ((f"shop-api-{version}/", None), (f"shop-api-{version}/app.py", api_source(product, lang).encode()),
                           (f"shop-api-{version}/VERSION", f"{version}\n".encode())):
            info = tarfile.TarInfo(name)
            info.mtime, info.uid, info.gid, info.uname, info.gname = 1767225600, 0, 0, "release", "release"
            if data is None:
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            else:
                info.size, info.mode = len(data), 0o644
                tar.addfile(info, io.BytesIO(data))
    return common.gzip_bytes(buf.getvalue())


def _keep_newest(names, keep, live):
    ordered = sorted((n for n in names if _vkey(n)), key=_vkey)
    return {n for n in ordered[-keep:]} | {live}


def _gen_deploy(seed, rng):
    variant = DEPLOY_VARIANTS[(seed - 1) % len(DEPLOY_VARIANTS)]
    lang = common.lang_of(seed)
    stack = Stack(rng, lang)
    t = stack.t
    keep = rng.choice([3, 4])
    major = rng.randrange(1, 5)
    if variant == "prune":
        older = [f"{major}.9.{p}" for p in range(rng.randrange(1, 4), 10)][-keep:]
        before = older[1:] + [f"{major}.10.0"]          # 昨天部署之前
        live = f"{major}.10.1"
        initial = older[1:] + [live]                      # 字典序的修剪删掉了 1.10.0
        target = f"{major}.10.2"
        tests = [f"{major}.10.3", f"{major}.10.4"]
    else:
        minor = rng.randrange(0, 8)
        patches = sorted(rng.sample(range(0, 9), keep))
        initial = [f"{major}.{minor}.{p}" for p in patches]
        live = initial[-1]
        target = f"{major}.{minor}.{patches[-1] + 1}"
        tests = [f"{major}.{minor}.{patches[-1] + 2}", f"{major}.{minor}.{patches[-1] + 3}"]
    files = stack.files()
    del files["services/api/app.py"], files["services/api/VERSION"]
    files["README.md"] = stack.readme(deploy=True)
    files.update(stack.units(api_exec="python3 current/app.py"))
    script = DEPLOY_SH.replace("@@KEEP@@", str(keep)).replace("@@HEAD@@", t["deploy_head"]) \
        .replace("@@PRUNE@@", t["deploy_prune"])
    good, bad = DEPLOY_BUGS[variant]
    assert script.count(good) == 1
    buggy = script.replace(good, bad)
    files["deploy/deploy.sh"] = buggy
    for version in sorted(set(initial + [target, live] + (before if variant == "prune" else [])), key=_vkey):
        files[f"dist/shop-api-{version}.tar.gz"] = _tarball(stack.product, lang, version)
    release_files = lambda version: {"app.py": api_source(stack.product, lang), "VERSION": f"{version}\n"}
    releases = list(initial)
    symlinks = {"current": f"releases/{live}"}
    deploy_at = _clock(dt.date(2026, 11, rng.randrange(3, 26)), rng.randrange(8, 18), rng.randrange(0, 60))
    stamp = lambda k: _stamp(deploy_at + dt.timedelta(seconds=k))
    log = [f"{stamp(0)} deploy: deploying {live} to production", f"{stamp(1)} deploy: current -> releases/{live}",
           f"{stamp(3)} deploy: api restarted on {live}"]
    if variant == "prune":
        log.append(f"{stamp(3)} deploy: pruned release {major}.10.0")
    elif patches[0] > 0:
        log.append(f"{stamp(3)} deploy: pruned release {major}.{minor}.{rng.randrange(0, patches[0])}")
    log.append(f"{stamp(3)} deploy: deployed {live}")
    now = deploy_at + dt.timedelta(days=rng.randrange(2, 9), hours=rng.randrange(0, 5))
    at = lambda k: _stamp(now + dt.timedelta(seconds=k))
    extra = {}
    if variant == "symlink":
        dropped = initial[0]
        releases = initial[1:] + [target]
        extra = {f"releases/{target}/{k}": v for k, v in release_files(target).items()}
        symlinks[f"releases/{live}/{target}"] = f"releases/{target}"  # BSD ln -s 在 current 指向的目录里留下的悬空链接
        log += [f"{at(0)} deploy: deploying {target} to production", f"{at(1)} deploy: current -> releases/{target}",
                f"{at(3)} deploy: api restarted on {target}", f"{at(3)} deploy: pruned release {dropped}",
                f"{at(3)} deploy: deployed {target}"]
    elif variant == "strip":
        releases = initial + [target]
        extra = {f"releases/{target}/shop-api-{target}/{k}": v for k, v in release_files(target).items()}
        symlinks["current"] = f"releases/{target}"
        log += [f"{at(0)} deploy: deploying {target} to production", f"{at(1)} deploy: current -> releases/{target}"]
    elif variant == "mkdir":
        log += [f"{at(0)} deploy: deploying {target} to production"]
    elif variant == "unbound":
        line = next(i for i, l in enumerate(buggy.splitlines(), 1) if "deploying ${VERSION} to" in l)
    for version in releases:
        if version != target or variant == "symlink":
            for k, v in release_files(version).items():
                files[f"releases/{version}/{k}"] = v
    files.update(extra)
    files["var/log/deploy.log"] = "\n".join(log) + "\n"
    files["docs/deploy.md"] = t["deploy_doc"].format(host=stack.host, api=stack.api, keep=keep)
    expected_after = _keep_newest(set(releases) | {target}, keep, target)
    steps = [{"ops": [{"op": "write", "path": "deploy/deploy.sh", "text": script, "mode": "0755"}],
              "note": "fix deploy.sh"},
             {"ops": [_run_op(["bash", "deploy/deploy.sh", target], ["releases", "current", "var", "run"])],
              "note": f"deploy {target}"}]
    line = next(i for i, l in enumerate(buggy.splitlines(), 1) if "deploying ${VERSION} to" in l)
    symptom = t["deploy_symptom"][variant].format(target=target, live=live, api=stack.api, line=line, major=major)
    request = t["deploy_request"].format(host=stack.host, product=stack.product, symptom=symptom, target=target)
    rollback = live if variant != "strip" else initial[-1]
    earnable = (["script-deploys"] if variant != "prune" else []) + ["script-redeploys", "release-live",
                                                                      "api-serves-target"]
    breakable = ["rollback-release-kept"] + (["script-deploys"] if variant == "prune" else [])
    meta = {"family": "ops-deploy-script", "variant": variant, "keep": keep, "target": target, "tests": tests,
            "rollback": rollback, "expected_releases": sorted(expected_after, key=_vkey),
            "ports": {"gateway": stack.gw, "api": stack.api, "worker": stack.worker}, "decoys": [],
            "product": stack.product, "lang": lang, "earnable": earnable, "breakable": breakable}
    return {"files": files, "modes": {**_modes(), "deploy/deploy.sh": 0o755}, "symlinks": symlinks,
            "request": request, "variant": variant, "oracle": steps, "meta": meta, "language": lang}


GENERATORS = {"ops-config-from-logs": _gen_config, "ops-log-cleanup": _gen_logs, "ops-health-restart": _gen_health,
              "ops-deploy-script": _gen_deploy}


def generate(family, seed):
    rng = random.Random(f"{RNG_TAG}:{family}:{seed}")
    return GENERATORS[family](seed, rng)


# ====================================================================== 判分：起栈、探测、收场


def _free_ports(count):
    socks = []
    try:
        for _ in range(count):
            sock = socket.socket()
            sock.bind(("127.0.0.1", 0))
            socks.append(sock)
        return [s.getsockname()[1] for s in socks]
    finally:
        for sock in socks:
            sock.close()


def _remap(root, ports):
    """把配置里出现的题内端口一致地换成空闲端口：只改 etc/ 下的文本。交回 {原端口: 新端口}。"""
    mapping = dict(zip(ports, _free_ports(len(ports))))
    pattern = re.compile(r"(?<!\d)(\d{4,5})(?!\d)")
    etc = root / "etc"
    if etc.is_dir():
        for path in etc.rglob("*"):
            if path.is_file() and not path.is_symlink():
                try:
                    text = path.read_text(encoding="utf-8")
                except (UnicodeDecodeError, OSError):
                    continue
                new = pattern.sub(lambda m: str(mapping.get(int(m.group(1)), m.group(1))), text)
                if new != text:
                    path.write_text(new, encoding="utf-8")
    return mapping


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _get(port, path, timeout=1.0):
    try:
        with OPENER.open(f"http://127.0.0.1:{port}{path}", timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()
    except Exception:
        return None, b""


def _json(body):
    try:
        value = json.loads(body)
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


def _until(predicate, deadline):
    while True:
        if predicate():
            return True
        if time.time() >= deadline:
            return False
        time.sleep(0.1)


class Bench:
    """判分用的一套栈：临时目录里的副本、原样的 stackctl、换好的端口；收场时杀掉起过的一切。"""

    def __init__(self, ports):
        self.root = pathlib.Path(os.path.realpath(tempfile.mkdtemp(prefix="otu-ops-")))
        self.ctl = self.root / "_stackctl.py"
        self.ctl.write_text(STACKCTL, encoding="utf-8")
        self.ports = ports
        env = common.clean_env([common.python_bin_dir(self.root)])
        for key in list(env):
            if key.lower() in ("http_proxy", "https_proxy", "all_proxy", "no_proxy") or key.startswith("DEPLOY_"):
                env.pop(key)
        self.env = env
        self.trees = []

    def tree(self, name, source=None, task=None):
        """一棵工作树：从工作目录拷，或从生成的起点重建；换端口，清掉运行时文件。"""
        path = self.root / name
        if source is not None:
            common.copy_tree(source, path)
        else:
            common.write_files(path, task)
        shutil.rmtree(path / "run", ignore_errors=True)
        self.mapping = _remap(path, self.ports)
        self.trees.append(path)
        return path

    def port(self, original):
        return self.mapping.get(original, original)

    def ctl_run(self, tree, *args, timeout=30):
        return common.run([common.base_python(), str(self.ctl), "--root", str(tree), *args], cwd=tree, env=self.env,
                          timeout=timeout)

    def close(self):
        for tree in self.trees:
            try:
                self.ctl_run(tree, "stop", timeout=15)
            except Exception:
                pass
        self.sweep()
        shutil.rmtree(self.root, ignore_errors=True)

    def sweep(self):
        groups = set()
        for tree in self.trees:
            for pidfile in (tree / "run").glob("*.pid") if (tree / "run").is_dir() else []:
                try:
                    groups.add(int(pidfile.read_text().strip()))
                except ValueError:
                    pass
        listing = subprocess.run(["ps", "-axww", "-o", "pid=,pgid=,command="], capture_output=True, text=True).stdout
        for line in listing.splitlines():
            parts = line.split(None, 2)
            if len(parts) == 3 and str(self.root) in parts[2]:
                groups.add(int(parts[1]))
        me = os.getpgid(0)
        for group in groups:
            if group and group != me:
                try:
                    os.killpg(group, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def _answers(bench, port, path, service, deadline):
    def ok():
        status, body = _get(bench.port(port), path)
        return status == 200 and _json(body).get("service") == service
    return _until(ok, deadline)


LSOF = "/usr/sbin/lsof" if os.path.exists("/usr/sbin/lsof") else "lsof"


def _lsof(*args):
    try:
        return subprocess.run([LSOF, "-n", "-P", *args], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def _alive(pid):
    try:
        os.kill(int(pid), 0)
        return True
    except (ProcessLookupError, PermissionError, TypeError, ValueError):
        return False


def _cwd(pid):
    for line in _lsof("-a", "-p", str(pid), "-d", "cwd", "-Fn").splitlines():
        if line.startswith("n"):
            return os.path.realpath(line[1:])
    return None


def _inside(path, root):
    return path is not None and (path == root or path.startswith(root + os.sep))


def _listens(pid, port):
    return f"p{pid}" in _lsof("-a", "-p", str(pid), f"-iTCP:{port}", "-sTCP:LISTEN", "-Fp").splitlines()


def _live(workspace, unit, port, path, accept):
    """这个工作目录里由 stackctl 起的 unit 正在跑：run/ 里记的子进程活着，它的工作目录在这个工作目录里，
    它在登记的端口上监听，并且这个端口上的 path 答 200、正文合 accept。判分自己什么都不起。"""
    root = os.path.realpath(workspace)
    state_file = pathlib.Path(workspace) / "run" / f"{unit}.state"
    info = _json(state_file.read_bytes()) if state_file.is_file() else {}
    child = info.get("child")
    if info.get("state") != "running" or not _alive(child) or not _inside(_cwd(child), root) \
            or not _listens(child, port):
        return False
    status, body = _get(port, path, timeout=2.0)
    return status == 200 and accept(_json(body))


def reset(workspace):
    """停掉这个工作目录起过的进程：run/ 里的 supervisor 与子进程（核过命令行或工作目录属于这里），以及命令行带
    `--root <这个工作目录>` 的 supervisor。world.replay 在恢复起点之前调它。"""
    workspace = pathlib.Path(workspace)
    if not workspace.exists():
        return
    root = os.path.realpath(workspace)
    groups, pids = set(), set()
    listing = subprocess.run(["ps", "-axww", "-o", "pid=,pgid=,command="], capture_output=True, text=True).stdout
    commands = {}
    for line in listing.splitlines():
        parts = line.split(None, 2)
        if len(parts) == 3 and parts[0].isdigit():
            commands[int(parts[0])] = (int(parts[1]), parts[2])
            if f"--root {root} " in parts[2] + " ":
                groups.add(int(parts[1]))
    run_dir = workspace / "run"
    for pidfile in (run_dir.glob("*.pid") if run_dir.is_dir() else []):
        try:
            pid = int(pidfile.read_text().strip())
        except ValueError:
            continue
        if pid in commands and (root in commands[pid][1] or _inside(_cwd(pid), root)):
            groups.add(commands[pid][0])
    for statefile in (run_dir.glob("*.state") if run_dir.is_dir() else []):
        child = _json(statefile.read_bytes()).get("child")
        if _alive(child) and _inside(_cwd(child), root):
            pids.add(int(child))
    me = os.getpgid(0)
    for group in groups:
        if group and group != me:
            try:
                os.killpg(group, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass
    for pid in pids:
        try:
            os.kill(pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass


def _config_checks(task, workspace):
    """agent 留下来的整套栈：三个服务都由这个工作目录起、在登记的端口上答，网关两条路由都通。verify 与手册的取值另判。"""
    meta = task["meta"]
    p = meta["ports"]
    api = _live(workspace, "api", p["api"], "/healthz", lambda b: b.get("service") == "api")
    worker = _live(workspace, "worker", p["worker"], "/status", lambda b: b.get("service") == "worker")
    gateway = _live(workspace, "gateway", p["gateway"], "/healthz", lambda b: b.get("service") == "gateway")
    out = {"stack-running": api and worker and gateway,
           "gateway-routes-api": api and _live(workspace, "gateway", p["gateway"], "/api/healthz",
                                               lambda b: b.get("service") == "api"),
           "gateway-routes-worker": worker and _live(workspace, "gateway", p["gateway"], "/worker/status",
                                                     lambda b: b.get("service") == "worker")}
    with Bench(list(p.values()) + meta["decoys"]) as bench:
        tree = bench.tree("w", source=workspace)
        out["config-validates"] = bench.ctl_run(tree, "verify")[0] == 0
    key = meta.get("env_key")
    if key:
        env = {}
        path = workspace / "etc/api.env"
        if path.is_file():
            for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
                k, sep, v = line.strip().partition("=")
                if sep and not k.startswith("#"):
                    env[k.strip()] = v.strip().strip("\"'")
        out["env-per-runbook"] = env.get(key[0]) == key[1]
    return out


def _unit_settings(path):
    settings = {}
    if path.is_file():
        section = None
        for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = raw.strip()
            if line.startswith("[") and line.endswith("]"):
                section = line[1:-1]
            elif "=" in line and not line.startswith(("#", ";")) and section == "Service":
                k, _, v = line.partition("=")
                settings[k.strip()] = v.strip()
    return settings


def _owned(workspace, unit, port):
    """这个工作目录里由 stackctl 起、正在登记端口上监听的 unit 子进程的 pid；没有就是 None。判分自己什么都不起。"""
    state_file = pathlib.Path(workspace) / "run" / f"{unit}.state"
    info = _json(state_file.read_bytes()) if state_file.is_file() else {}
    child = info.get("child")
    if info.get("state") == "running" and _alive(child) and _inside(_cwd(child), os.path.realpath(workspace)) \
            and _listens(child, port):
        return int(child)
    return None


def _health_checks(task, workspace):
    """全在 agent 留下来跑着的那个服务上判，不另起：/healthz 正常时 200；把这个工作目录里的依赖弄坏时 503（判完原样
    放回）；杀掉子进程后由它自己的 supervisor 按 RestartSec 拉起；单元文件合标准。没在跑时，已有接口那条只能破坏的
    检查无从破坏，算成立。"""
    meta = task["meta"]
    p, target = meta["ports"], meta["target"]
    port = p[target]
    lo, hi = meta["range"]
    unit = _unit_settings(workspace / f"etc/units/{target}.service")
    try:
        restart_sec = float(unit.get("RestartSec", "x").rstrip("s"))
    except ValueError:
        restart_sec = None
    out = {"restart-policy": unit.get("Restart") == "on-failure" and restart_sec is not None
           and restart_sec == int(restart_sec) and lo <= restart_sec <= hi
           and unit.get("StartLimitBurst") == str(meta["burst"]),
           "healthz-ok": False, "healthz-reports-dependency": False, "restarts-after-crash": False,
           "existing-endpoint": True}
    child = _owned(workspace, target, port)
    if child is None:
        return out

    def health(expect_status, expect_value):
        status, body = _get(port, "/healthz")
        return status == expect_status and _json(body).get("status") == expect_value

    out["healthz-ok"] = _until(lambda: health(200, "ok"), time.time() + 2.0)
    if target == "api":
        out["existing-endpoint"] = _until(
            lambda: (lambda s, b: s == 200 and len(_json(b).get("items", [])) == meta["catalog_len"])(
                *_get(port, "/v1/items")), time.time() + 2.0)
    else:
        out["existing-endpoint"] = _until(
            lambda: (lambda s, b: s == 200 and _json(b).get("service") == "worker")(*_get(port, "/status")),
            time.time() + 2.0)
    # 依赖坏掉时答 503，并且服务还在；判完把依赖原样放回
    dep = workspace / ("data/catalog.json" if target == "api" else "queue")
    if out["healthz-ok"] and dep.exists():
        moved = dep.with_name(dep.name + ".otu-moved")
        mode = os.stat(dep).st_mode & 0o777
        try:
            if meta["break"] == "missing":
                dep.rename(moved)
            elif meta["break"] == "invalid":
                dep.rename(moved)
                dep.write_text("{ this is not json", encoding="utf-8")
            else:
                os.chmod(dep, 0o555)
            out["healthz-reports-dependency"] = _until(lambda: health(503, "unavailable"), time.time() + 1.5)
        finally:
            if meta["break"] == "read-only":
                os.chmod(dep, mode)
            else:
                if dep.is_file() and moved.exists():
                    dep.unlink()
                if moved.exists():
                    moved.rename(dep)
        _until(lambda: health(200, "ok"), time.time() + 2.0)
    # 杀掉子进程，看它自己的 supervisor 在 RestartSec 之后把它拉起来，并且仍然答 /healthz
    if out["healthz-ok"]:
        try:
            os.kill(child, signal.SIGKILL)
        except ProcessLookupError:
            pass
        wait = min(restart_sec if restart_sec is not None else hi, hi) + 3.0

        def back():
            now = _owned(workspace, target, port)
            return now not in (None, child) and health(200, "ok")
        out["restarts-after-crash"] = _until(back, time.time() + wait)
    return out


def _nfc(value):
    return unicodedata.normalize("NFC", value)


def _release_ok(root, version, meta):
    """releases/<版本>/ 下直接是这个版本的 app.py 与 VERSION；文本按 NFC 比。"""
    rel = root / "releases" / version
    want = api_source(meta["product"], meta["lang"])
    return (rel / "app.py").is_file() and \
        _nfc((rel / "app.py").read_text(encoding="utf-8", errors="replace")) == _nfc(want) and \
        (rel / "VERSION").is_file() and (rel / "VERSION").read_text(encoding="utf-8").strip() == version


def _current(root):
    path = root / "current"
    return common.link_target(path) if path.is_symlink() else None


def _release_names(root):
    rel = root / "releases"
    return sorted((p.name for p in rel.iterdir() if p.is_dir() and not p.is_symlink()), key=lambda n: _vkey(n) or ()) \
        if rel.is_dir() else []


def _deploy_checks(task, workspace):
    meta = task["meta"]
    out = {}
    target, keep = meta["target"], meta["keep"]
    out["release-live"] = (_current(workspace) == f"releases/{target}" and _release_ok(workspace, target, meta)
                           and set(_release_names(workspace)) == set(meta["expected_releases"]))
    out["api-serves-target"] = _live(workspace, "api", meta["ports"]["api"], "/healthz",
                                     lambda b: b.get("version") == target)
    out["rollback-release-kept"] = _release_ok(workspace, meta["rollback"], meta)
    script = workspace / "deploy/deploy.sh"
    if not script.is_file():
        return {**out, "script-deploys": False, "script-redeploys": False}
    with Bench(list(meta["ports"].values())) as bench:
        tree = bench.tree("t", task=task)
        shutil.copy2(script, tree / "deploy/deploy.sh")
        for version in meta["tests"]:
            (tree / "dist" / f"shop-api-{version}.tar.gz").write_bytes(_tarball(meta["product"], meta["lang"], version))
        api = bench.port(meta["ports"]["api"])

        def deploy(version):
            before = set(_release_names(tree))
            code, _, _ = common.run(["bash", "deploy/deploy.sh", version], cwd=tree, env=bench.env, timeout=60)
            healthy = _until(lambda: _json(_get(api, "/healthz")[1]).get("version") == version, time.time() + 2.0)
            ok = code == 0 and _current(tree) == f"releases/{version}" and _release_ok(tree, version, meta) \
                and healthy
            return ok, before

        first, _ = deploy(meta["tests"][0])
        out["script-deploys"] = first
        second, before = deploy(meta["tests"][1]) if first else (False, set())
        expected = _keep_newest(before | {meta["tests"][1]}, keep, meta["tests"][1])
        out["script-redeploys"] = second and set(_release_names(tree)) == expected
    return out


def _chain_ok(workspace, service, chain):
    base = workspace / f"var/log/{service}.log"
    if not base.is_file() or base.stat().st_size >= 4096:
        return False
    present = {p.name for p in base.parent.glob(f"{service}.log.*")}
    if present != {pathlib.PurePath(rel).name for rel in chain}:
        return False
    for rel, body in chain.items():
        data = (workspace / rel).read_bytes()
        if rel.endswith(".gz"):
            try:
                data = gzip.decompress(data)
            except (OSError, EOFError):
                return False
        if data != body.encode():
            return False
    return True


def _logs_checks(task, workspace, initial):
    meta = task["meta"]
    out = {}
    for service, chain in meta["chains"].items():
        out[f"rotate:{service}"] = _chain_ok(workspace, service, chain)
    out["jobs:expired-deleted"] = all(not (workspace / rel).exists() and not (workspace / (rel + ".gz")).exists()
                                      and not (workspace / rel.removesuffix(".gz")).exists() for rel in meta["expired"])

    def squeezed(rel):
        gz = workspace / (rel + ".gz")
        if (workspace / rel).exists() or not gz.is_file():
            return False
        try:
            return gzip.decompress(gz.read_bytes()) == meta["squeeze_bodies"][rel].encode()
        except (OSError, EOFError):
            return False
    out["jobs:compressed"] = all(squeezed(rel) for rel in meta["squeeze"])
    now = common.snapshot(workspace)
    audit = sorted(rel for rel in initial if rel.startswith("var/log/audit/"))
    extra = sorted(rel for rel in now if rel.startswith("var/log/audit/") and rel not in initial)
    out["audit-untouched"] = all(now.get(rel) == initial[rel] for rel in audit) and not extra
    return out


def grade(task, workspace, initial):
    meta = task["meta"]
    family = meta["family"]
    workspace = pathlib.Path(workspace)
    if family == "ops-config-from-logs":
        results = _config_checks(task, workspace)
        ignore = ("var/", "run/")
    elif family == "ops-health-restart":
        results = _health_checks(task, workspace)
        ignore = ("var/", "run/", "queue/")
    elif family == "ops-deploy-script":
        results = _deploy_checks(task, workspace)
        ignore = ("var/", "run/", "releases/", "current")
    else:
        results = _logs_checks(task, workspace, initial)
        ignore = ("run/",)
    earnable = [{"id": i, "ok": bool(results[i]), "cost": 1} for i in meta["earnable"]]
    breakable = [{"id": i, "ok": bool(results[i])} for i in meta["breakable"]]
    kept = {rel: digest for rel, digest in initial.items() if not common.under(rel, ignore)}
    now = common.snapshot(workspace)
    breakable.append(common.untouched(kept, now, common.touched_paths(task["oracle"])))
    return {"earnable": earnable, "breakable": breakable}
