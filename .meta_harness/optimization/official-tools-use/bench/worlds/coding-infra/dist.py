"""分布式：三种为本世界写的小分布式系统，跑在一个确定性的离散事件模拟器里（coding-infra 的 distributed 子领域）。

公开来源没有「修一致性、复制或去重缺陷，按状态判分」又能本机跑的题（S 计划第 1 节；F1 空白），
MIT 6.824 的实验骨架没有明确许可，不用。所以模拟器、三个系统、用例与规格都是这里写的。

- 模拟器 `sim/core.py`：虚拟时钟、事件堆、种子随机数、能延迟、乱序、丢包、分区的网络、每个节点的持久盘、
  崩溃与重启、生成器写的进程。不读墙钟，同一个种子每次跑都一样。
- `distributed-replication-bug`：主备复制的键值库（视图与 epoch）。缺陷四选一：版本检查丢了（丢更新，
  分客户端与服务端两处）、备份收到就应用不按序号、主节点没等备份确认就答复、读不做 epoch 确认（换主后读到旧值）。
- `distributed-queue-duplicates`：带租约的任务队列与幂等的副作用服务。缺陷四选一：确认不核租约令牌、
  副作用不带或不认幂等键（分 worker 与服务两处）、长任务不续租、幂等表不在持久盘上。
- `distributed-retry-backoff`：只试一次的 API 客户端，要照 docs/retry-policy.md 加重试：可重试的错误、
  次数上限、指数退避与上限、抖动（用客户端自带的种子随机数）、Retry-After、总时限、同一个请求号。数字按种子变。

判分：工作目录拷到临时目录，`sim/` 与 `tests/` 换回原样（改它们不算数），再加一份不进工作目录的隐藏用例
（同样的性质，换参数与种子），用基础解释器跑 unittest。必经点是生成器声明的起点失败的用例（看得见的与隐藏的），
每条代价 1；只能破坏的是起点就过的用例现在仍过。参考解是改好的那一个文件（整份写入）。
重试家族的期望时间点由参考解在模拟器里跑出来（金标准由代码算）。
"""

import importlib.util
import math
import pathlib
import random
import re
import shutil
import unicodedata

HERE = pathlib.Path(__file__).resolve().parent
VERSION = "coding-infra-dist v1"
PROTECTED = ("sim", "tests")
HIDDEN = "tests/test_zz_acceptance.py"


def _common():
    spec = importlib.util.spec_from_file_location("coding_infra_common_dist", HERE / "common.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = _common()


def _text():
    spec = importlib.util.spec_from_file_location("coding_infra_dist_text", HERE / "dist_text.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


TEXT = _text()

LICENSE = "constructed for this world: simulator, systems, tests and specifications written here; no third-party code"
MATERIAL = ("written for this world: a deterministic discrete-event simulator and small distributed systems modelled on "
            "textbook designs (primary-backup replication with views and epochs, leased work queues with idempotent "
            "side effects, client retry with capped exponential backoff and jitter); MIT 6.824 lab skeletons were not "
            "used because they carry no clear licence")
BUILT = ("a small Python repository: a deterministic simulator (sim/), one distributed system with a seeded bug or a "
         "missing behaviour, its unittest suite and the written specification; no business endpoint")
FAMILIES = {
    "distributed-replication-bug": {
        "count": 12, "license": LICENSE, "terms": "open", "material": MATERIAL, "built": BUILT,
        "task_type": "brief's distributed list: fix a seeded consistency bug (lost update, stale read after failover, "
                     "out-of-order replication, acknowledging before replication) that a deterministic test exposes; "
                     "G §1 rank 4 (incident triage to a code fix) and its note that distributed-systems work appears "
                     "inside SRE products",
    },
    "distributed-queue-duplicates": {
        "count": 12, "license": LICENSE, "terms": "open", "material": MATERIAL, "built": BUILT,
        "task_type": "brief's distributed list: fix duplicate job processing or a missing idempotency key in a leased "
                     "job queue, exposed by a deterministic test; G §1 rank 1 (fix a bug in an existing codebase) "
                     "and rank 4 (production incident to code fix)",
    },
    "distributed-retry-backoff": {
        "count": 12, "license": LICENSE, "terms": "open", "material": MATERIAL, "built": BUILT,
        "task_type": "brief's distributed list: add retry with capped exponential backoff and jitter where the "
                     "written policy requires it; G §1 rank 1 (change code in an existing codebase to a written "
                     "requirement)",
    },
}


def fill(text, values, lang="en"):
    """先把 {{c:键}} 换成这种语言的注释与文档字符串（dist_text.C），再把 {{名字}} 换成值；
    值为空串的占位符独占一行时，连这一行一起去掉。值（代码片段）里也可以有 {{c:键}}，所以做两遍。"""
    for _ in range(2):
        text = re.sub(r"\{\{c:([a-z0-9_]+)\}\}", lambda m: TEXT.C[m.group(1)][lang], text)
        for key, value in values.items():
            value = str(value)
            if value == "" or value.endswith("\n"):
                text = text.replace("{{" + key + "}}\n", value)
            text = text.replace("{{" + key + "}}", value)
    if "{{" in text:
        raise ValueError(f"unfilled placeholder near {text[text.index('{{'):][:40]!r}")
    return text


def _cap(text):
    return text[:1].upper() + text[1:]


def _heading(title, lang):
    return _cap(title) if lang in ("en", "fr", "ru") else title


def _test_id(module, cls, method):
    return f"tests.{module}.{cls}.{method}"


SIM_CORE = r'''"""{{c:sim_module}}"""

import copy
import heapq
import random


class SimulationError(Exception):
    """{{c:sim_error}}"""


class Simulator:
    def __init__(self, seed=0, min_delay=1.0, max_delay=5.0):
        self.seed = seed
        self.rng = random.Random(seed)
        self.now = 0.0
        self.nodes = {}
        self.disks = {}
        self.network = Network(self, min_delay, max_delay)
        self._events = []
        self._seq = 0

    def schedule(self, delay, fn, *args):
        """{{c:sim_schedule}}"""
        if delay < 0:
            raise ValueError(f"negative delay {delay}")
        self._seq += 1
        heapq.heappush(self._events, (self.now + delay, self._seq, fn, args))

    def _step(self):
        when, _, fn, args = heapq.heappop(self._events)
        self.now = when
        fn(*args)

    def run(self, until=None, max_events=500_000):
        """{{c:sim_run}}"""
        count = 0
        while self._events and (until is None or self._events[0][0] <= until):
            self._step()
            count += 1
            if count > max_events:
                raise SimulationError(f"more than {max_events} events by t={self.now}; is something looping?")
        if until is not None and self.now < until:
            self.now = until

    def run_until(self, predicate, limit=600_000.0, max_events=500_000):
        """{{c:sim_run_until}}"""
        count = 0
        while not predicate():
            if not self._events or self._events[0][0] > limit:
                return False
            self._step()
            count += 1
            if count > max_events:
                raise SimulationError(f"more than {max_events} events by t={self.now}; is something looping?")
        return True

    def add(self, node):
        if node.name in self.nodes:
            raise SimulationError(f"two nodes named {node.name!r}")
        self.nodes[node.name] = node
        return node

    def disk(self, name):
        """{{c:sim_disk}}"""
        return self.disks.setdefault(name, {})

    def spawn(self, generator, owner=None):
        """{{c:sim_spawn}}"""
        process = Process(self, generator, owner)
        self.schedule(0, process._resume, None)
        return process


class Network:
    """{{c:sim_network}}"""

    def __init__(self, sim, min_delay, max_delay):
        self.sim = sim
        self.min_delay = min_delay
        self.max_delay = max_delay
        self.drop_rate = 0.0
        self.blocked = set()
        self.rules = []
        self.sent = 0
        self.dropped = 0

    def add_rule(self, rule):
        """{{c:sim_add_rule}}"""
        self.rules.append(rule)

    def send(self, src, dst, msg):
        self.sent += 1
        if (src, dst) in self.blocked or (self.drop_rate and self.sim.rng.random() < self.drop_rate):
            self.dropped += 1
            return
        delay = None
        for rule in self.rules:
            delay = rule(src, dst, msg)
            if delay is not None:
                break
        if delay is None:
            delay = self.sim.rng.uniform(self.min_delay, self.max_delay)
        self.sim.schedule(delay, self._deliver, src, dst, copy.deepcopy(msg))

    def _deliver(self, src, dst, msg):
        node = self.sim.nodes.get(dst)
        if (src, dst) in self.blocked or node is None or not node.alive:
            self.dropped += 1
            return
        node.receive(src, msg)

    def cut(self, src, dst):
        """{{c:sim_cut}}"""
        self.blocked.add((src, dst))

    def partition(self, side_a, side_b):
        """{{c:sim_partition}}"""
        for a in side_a:
            for b in side_b:
                self.blocked.add((a, b))
                self.blocked.add((b, a))

    def heal(self):
        self.blocked.clear()


class Node:
    """{{c:sim_node}}"""

    def __init__(self, sim, name):
        self.sim = sim
        self.name = name
        self.alive = True
        self.incarnation = 0
        self.disk = sim.disk(name)
        self._pending = {}
        self._next_call = 0
        sim.add(self)
        self.start()

    def start(self):
        """{{c:sim_start}}"""

    @property
    def now(self):
        return self.sim.now

    def send(self, dst, msg):
        if self.alive:
            self.sim.network.send(self.name, dst, msg)

    def receive(self, src, msg):
        if msg.get("type") == "reply":
            waiter = self._pending.pop(msg.get("call"), None)
            if waiter is not None:
                waiter(msg)
            return
        handler = getattr(self, "on_" + str(msg.get("type")), None)
        if handler is None:
            raise SimulationError(f"{self.name} has no handler for message type {msg.get('type')!r}")
        handler(src, msg)

    def reply(self, dst, request, **fields):
        """{{c:sim_reply}}"""
        self.send(dst, {"type": "reply", "call": request.get("call"), **fields})

    def after(self, delay, fn, *args):
        """{{c:sim_after}}"""
        incarnation = self.incarnation

        def fire():
            if self.alive and self.incarnation == incarnation:
                fn(*args)

        self.sim.schedule(delay, fire)

    def crash(self):
        """{{c:sim_crash}}"""
        self.alive = False
        self.incarnation += 1
        self._pending = {}

    def restart(self):
        self.alive = True
        self.incarnation += 1
        self._pending = {}
        self.start()

    def _call(self, dst, msg, timeout, waiter):
        self._next_call += 1
        call_id = f"{self.name}#{self.incarnation}.{self._next_call}"
        self._pending[call_id] = waiter
        self.send(dst, {**msg, "call": call_id})
        if timeout is not None:
            self.after(timeout, self._expire, call_id)

    def _expire(self, call_id):
        waiter = self._pending.pop(call_id, None)
        if waiter is not None:
            waiter({"type": "reply", "call": call_id, "ok": False, "error": "timeout"})


class Sleep:
    """{{c:sim_sleep}}"""

    def __init__(self, ms):
        if ms < 0:
            raise ValueError(f"negative sleep {ms}")
        self.ms = ms

    def _wait(self, process):
        process.sim.schedule(self.ms, process._resume, None)


class Call:
    """{{c:sim_call}}"""

    def __init__(self, node, dst, msg, timeout=None):
        self.node, self.dst, self.msg, self.timeout = node, dst, msg, timeout

    def _wait(self, process):
        self.node._call(self.dst, self.msg, self.timeout, process._resume)


class Join:
    """{{c:sim_join}}"""

    def __init__(self, process):
        self.process = process

    def _wait(self, process):
        if self.process.done:
            process.sim.schedule(0, process._resume, None)
        else:
            self.process._joiners.append(process)


class Process:
    def __init__(self, sim, generator, owner):
        self.sim = sim
        self.owner = owner
        self.incarnation = owner.incarnation if owner is not None else None
        self.done = False
        self.cancelled = False
        self.result = None
        self.error = None
        self._generator = generator
        self._joiners = []

    def cancel(self):
        self.cancelled = True

    def _alive(self):
        if self.cancelled or self.done:
            return False
        return self.owner is None or (self.owner.alive and self.owner.incarnation == self.incarnation)

    def _resume(self, value):
        if not self._alive():
            return
        try:
            waiting = self._generator.send(value)
        except StopIteration as stop:
            self._finish(stop.value, None)
            return
        except Exception as exc:  # {{c:sim_failed}}
            self._finish(None, exc)
            return
        if not hasattr(waiting, "_wait"):
            self._finish(None, SimulationError(f"a process yielded {waiting!r}; yield Sleep, Call or Join"))
            return
        waiting._wait(self)

    def _finish(self, result, error):
        self.done, self.result, self.error = True, result, error
        for other in self._joiners:
            self.sim.schedule(0, other._resume, None)
        self._joiners = []
'''


# ================================================================ 主备复制的键值库

KV_SKINS = [
    {"pkg": "cfgstore", "Title": "ConfigStore",
     "keys": ["feature.checkout.v2", "limits.upload_mb", "flags.dark_mode", "routing.eu_weight"],
     "values": ["on", "off", "128", "256", "0.25", "0.75"], "counter": "config.revision"},
    {"pkg": "sessions", "Title": "SessionStore",
     "keys": ["sess-4f2a91", "sess-77c0de", "sess-b81e02", "sess-0d5f3c"],
     "values": ["user-1042", "user-2210", "user-0007", "user-3115", "user-0988"], "counter": "sessions.issued"},
    {"pkg": "stock", "Title": "StockStore",
     "keys": ["sku-1042", "sku-2290", "sku-0315", "sku-7781"],
     "values": ["12", "40", "7", "0", "95"], "counter": "sku-1042.reserved"},
    {"pkg": "ratelimit", "Title": "RateLimitStore",
     "keys": ["tenant-acme", "tenant-globex", "tenant-initech", "tenant-umbrella"],
     "values": ["plan-free", "plan-pro", "plan-team", "plan-enterprise"], "counter": "tenant-acme:requests"},
    {"pkg": "scores", "Title": "ScoreStore",
     "keys": ["player-88", "player-12", "player-301", "player-47"],
     "values": ["silver", "gold", "bronze", "diamond"], "counter": "season-14.games"},
]

KV_SERVER = r'''"""{{c:kv_server_mod}}"""

from sim.core import Node


class Server(Node):
    def start(self):
        self.epoch = 0
        self.primary = None
        self.backups = []
        self.data = {}  # {{c:kv_c_data}}
        self.seq = 0  # {{c:kv_c_seq}}
        self.pending = {}  # {{c:kv_c_pending}}
        self.waiting = {}  # {{c:kv_c_waiting}}
        self.reads = {}  # {{c:kv_c_reads}}
        self.barriers = 0

    @property
    def is_primary(self):
        return self.primary == self.name

    # ------------------------------------------------------------ {{c:kv_sec_views}}

    def on_view(self, src, msg):
        if msg["epoch"] < self.epoch:
            return
        newer = msg["epoch"] > self.epoch
        self.epoch = msg["epoch"]
        self.primary = msg["primary"]
        self.backups = list(msg["backups"])
        if newer:
            self._fail_waiting()
        if newer and self.is_primary:
            for backup in self.backups:
                self.send(backup, {"type": "sync", "epoch": self.epoch, "seq": self.seq, "data": self.data})

    def on_stale(self, src, msg):
        """{{c:kv_stale_doc}}"""
        if msg["epoch"] > self.epoch and self.is_primary:
            self.primary = None
            self._fail_waiting()

    def _fail_waiting(self):
        for entry in [*self.waiting.values(), *self.reads.values()]:
            self.reply(entry["client"], entry["request"], ok=False, error="not_primary")
        self.waiting, self.reads = {}, {}

    # ------------------------------------------------------------ {{c:kv_sec_client}}

    def on_get(self, src, msg):
        if not self.is_primary:
            return self.reply(src, msg, ok=False, error="not_primary")
{{GET_BODY}}
    def _answer_read(self, client, request):
        value, version = self.data.get(request["key"], (None, 0))
        self.reply(client, request, ok=True, value=value, version=version)
{{PONG}}
    def on_put(self, src, msg):
        if not self.is_primary:
            return self.reply(src, msg, ok=False, error="not_primary")
        key = msg["key"]
        _, version = self.data.get(key, (None, 0))
{{VERSION_CHECK}}        self.seq += 1
        version += 1
        self.data[key] = (msg["value"], version)
        entry = {"type": "replicate", "epoch": self.epoch, "seq": self.seq, "key": key, "value": msg["value"],
                 "version": version}
{{REPLICATE}}
    def on_replicate_ack(self, src, msg):
{{ACK_BODY}}
    # ------------------------------------------------------------ {{c:kv_sec_repl}}

    def on_sync(self, src, msg):
        if msg["epoch"] < self.epoch:
            return self.send(src, {"type": "stale", "epoch": self.epoch})
        self.epoch = msg["epoch"]
        self.data = dict(msg["data"])
        self.seq = msg["seq"]
        self.pending = {seq: entry for seq, entry in self.pending.items()
                        if seq > self.seq and entry["epoch"] >= self.epoch}
{{AFTER_SYNC}}
    def on_replicate(self, src, msg):
        if msg["epoch"] < self.epoch:
            return self.send(src, {"type": "stale", "epoch": self.epoch})
{{APPLY}}
    def on_ping(self, src, msg):
        if msg["epoch"] < self.epoch:
            return self.send(src, {"type": "stale", "epoch": self.epoch})
        self.send(src, {"type": "pong", "epoch": msg["epoch"], "token": msg["token"]})
'''

KV_SNIPPETS = {
    "GET_BODY": (
        '''        if not self.backups:
            return self._answer_read(src, msg)
        # {{c:kv_c_barrier}}
        self.barriers += 1
        self.reads[self.barriers] = {"client": src, "request": msg, "acks": set()}
        for backup in self.backups:
            self.send(backup, {"type": "ping", "epoch": self.epoch, "token": self.barriers})

''',
        '''        # {{c:kv_c_fastread}}
        return self._answer_read(src, msg)

'''),
    "PONG": (
        '''
    def on_pong(self, src, msg):
        read = self.reads.get(msg["token"])
        if read is None or msg["epoch"] != self.epoch:
            return
        read["acks"].add(src)
        if read["acks"] >= set(self.backups):
            del self.reads[msg["token"]]
            self._answer_read(read["client"], read["request"])

''',
        '''
'''),
    "VERSION_CHECK": (
        '''        expected = msg.get("if_version")
        if expected is not None and expected != version:
            return self.reply(src, msg, ok=False, error="version_conflict", version=version)
''',
        ""),
    "REPLICATE": (
        '''        if not self.backups:
            return self.reply(src, msg, ok=True, version=version)
        self.waiting[self.seq] = {"client": src, "request": msg, "version": version, "acks": set()}
        for backup in self.backups:
            self.send(backup, entry)

''',
        '''        for backup in self.backups:
            self.send(backup, entry)
        self.reply(src, msg, ok=True, version=version)

'''),
    "ACK_BODY": (
        '''        write = self.waiting.get(msg["seq"])
        if write is None or msg["epoch"] != self.epoch:
            return
        write["acks"].add(src)
        if write["acks"] >= set(self.backups):
            del self.waiting[msg["seq"]]
            self.reply(write["client"], write["request"], ok=True, version=write["version"])

''',
        '''        pass  # {{c:kv_c_bgack}}

'''),
    "AFTER_SYNC": (
        '''        self._drain(src)

''',
        '''
'''),
    "APPLY": (
        '''        if msg["seq"] <= self.seq:
            return self.send(src, {"type": "replicate_ack", "epoch": msg["epoch"], "seq": msg["seq"]})
        self.pending[msg["seq"]] = msg
        self._drain(src)

    def _drain(self, primary):
        """{{c:kv_drain_doc}}"""
        while self.seq + 1 in self.pending:
            entry = self.pending.pop(self.seq + 1)
            self.data[entry["key"]] = (entry["value"], entry["version"])
            self.seq = entry["seq"]
            self.send(primary, {"type": "replicate_ack", "epoch": entry["epoch"], "seq": entry["seq"]})

''',
        '''        self.data[msg["key"]] = (msg["value"], msg["version"])
        self.seq = max(self.seq, msg["seq"])
        self.send(src, {"type": "replicate_ack", "epoch": msg["epoch"], "seq": msg["seq"]})

'''),
}
# 每个分支把哪几段换成有缺陷的那一版
KV_BUGGY = {
    "lost-update-server": ["VERSION_CHECK"],
    "lost-update-client": [],
    "ack-before-replication": ["REPLICATE", "ACK_BODY"],
    "out-of-order-apply": ["APPLY", "AFTER_SYNC"],
    "stale-read-after-failover": ["GET_BODY", "PONG"],
}

KV_COORDINATOR = r'''"""{{c:kv_coord_mod}}"""

from sim.core import Node


class Coordinator(Node):
    def start(self):
        self.epoch = 0
        self.view = None

    def install(self, primary, backups):
        """{{c:kv_install_doc}}"""
        self.epoch += 1
        self.view = {"epoch": self.epoch, "primary": primary, "backups": list(backups)}
        for server in [primary, *backups]:
            self.send(server, {"type": "view", **self.view})

    def on_where(self, src, msg):
        if self.view is None:
            return self.reply(src, msg, ok=False, error="no_view")
        self.reply(src, msg, ok=True, **self.view)
'''

KV_CLIENT = r'''"""{{c:kv_client_mod}}"""

from sim.core import Call, Node, Sleep


class Client(Node):
    def __init__(self, sim, name, coordinator, timeout=40.0, tries=30):
        self.coordinator = coordinator
        self.timeout = timeout
        self.tries = tries
        super().__init__(sim, name)

    def start(self):
        self.primary = None  # {{c:kv_c_cached}}

    def _find_primary(self):
        while self.primary is None:
            reply = yield Call(self, self.coordinator, {"type": "where"}, timeout=self.timeout)
            if reply.get("ok"):
                self.primary = reply["primary"]
            else:
                yield Sleep(5.0)
        return self.primary

    def _request(self, msg):
        for _ in range(self.tries):
            primary = yield from self._find_primary()
            reply = yield Call(self, primary, msg, timeout=self.timeout)
            if reply.get("ok") or reply.get("error") == "version_conflict":
                return reply
            self.primary = None  # {{c:kv_c_reask}}
            yield Sleep(5.0)
        return {"ok": False, "error": "unavailable"}

    def get(self, key):
        """{{c:kv_get_doc}}"""
        return (yield from self._request({"type": "get", "key": key}))

    def put(self, key, value, if_version=None):
        """{{c:kv_put_doc}}"""
        msg = {"type": "put", "key": key, "value": value}
        if if_version is not None:
            msg["if_version"] = if_version
        return (yield from self._request(msg))

    def incr(self, key, delta=1):
        """{{c:kv_incr_doc}}"""
        while True:
            current = yield from self.get(key)
            if not current.get("ok"):
                return current
            value = (current["value"] or 0) + delta
{{INCR_PUT}}            if result.get("error") != "version_conflict":
                return result
'''

KV_INCR = ('''            result = yield from self.put(key, value, if_version=current["version"])
''', '''            result = yield from self.put(key, value)
''')

KV_CLUSTER = r'''"""{{c:kv_cluster_mod}}"""

from sim.core import Simulator

from .client import Client
from .coordinator import Coordinator
from .server import Server


class Cluster:
    def __init__(self, seed, servers=3, clients=2, delay=(1.0, 5.0)):
        self.sim = Simulator(seed, *delay)
        self.coordinator = Coordinator(self.sim, "coordinator")
        names = [f"s{i}" for i in range(1, servers + 1)]
        self.servers = {name: Server(self.sim, name) for name in names}
        self.clients = [Client(self.sim, f"c{i}", "coordinator") for i in range(1, clients + 1)]
        self.coordinator.install(names[0], names[1:])
        self.sim.run(until=self.sim.now + 50.0)  # {{c:kv_c_settle}}

    def spawn(self, process):
        return self.sim.spawn(process)
'''

KV_INIT = r'''"""{{c:kv_init_mod}}"""

from .client import Client
from .cluster import Cluster
from .coordinator import Coordinator
from .server import Server

__all__ = ["Client", "Cluster", "Coordinator", "Server"]
'''

KV_SCENARIOS = r'''"""{{c:kv_scen_mod}}"""

from sim.core import Sleep
from {{pkg}}.cluster import Cluster


def _run(cluster, process, limit=60000.0):
    cluster.sim.run_until(lambda: process.done, limit=cluster.sim.now + limit)
    if not process.done:
        raise AssertionError(f"{{c:scen_timeout}}")
    if process.error is not None:
        raise process.error
    return process.result


def put_then_get(seed, key, value, delay):
    cluster = Cluster(seed, delay=delay)
    client = cluster.clients[0]

    def steps():
        written = yield from client.put(key, value)
        read = yield from client.get(key)
        return written, read

    return _run(cluster, cluster.spawn(steps()))


def versions(seed, key, values, delay):
    cluster = Cluster(seed, delay=delay)
    client = cluster.clients[0]

    def steps():
        out = []
        for value in values:
            reply = yield from client.put(key, value)
            out.append(reply.get("version"))
        return out

    return _run(cluster, cluster.spawn(steps()))


def stale_version_put(seed, key, first, second, delay):
    """{{c:kv_scen_stale}}"""
    cluster = Cluster(seed, delay=delay)
    client = cluster.clients[0]

    def steps():
        yield from client.put(key, first)
        rejected = yield from client.put(key, second, if_version=0)
        read = yield from client.get(key)
        return rejected, read["value"]

    return _run(cluster, cluster.spawn(steps()))


def concurrent_increments(seed, key, clients, times, delay):
    """{{c:kv_scen_incr}}"""
    cluster = Cluster(seed, clients=clients, delay=delay)

    def bump(client):
        for _ in range(times):
            reply = yield from client.incr(key)
            if not reply.get("ok"):
                raise AssertionError(f"{{c:kv_scen_incr_fail}}")

    for process in [cluster.spawn(bump(client)) for client in cluster.clients]:
        _run(cluster, process)

    def read():
        return (yield from cluster.clients[0].get(key))

    return _run(cluster, cluster.spawn(read()))["value"]


def write_then_failover(seed, key, value, delay, fail_at):
    """{{c:kv_scen_failover}}"""
    cluster = Cluster(seed, delay=delay)
    for backup in ("s2", "s3"):
        cluster.sim.network.cut("s1", backup)
    acked = []

    def write():
        reply = yield from cluster.clients[0].put(key, value)
        if reply.get("ok"):
            acked.append(value)

    writer = cluster.spawn(write())
    cluster.sim.run(until=cluster.sim.now + fail_at)
    cluster.servers["s1"].crash()
    cluster.coordinator.install("s2", ["s3"])
    _run(cluster, writer)

    def read():
        return (yield from cluster.clients[1].get(key))

    return acked, _run(cluster, cluster.spawn(read()))["value"]


def reordered_replication(seed, key, first, second, delay, slow, fast):
    """{{c:kv_scen_reorder}}"""
    cluster = Cluster(seed, delay=delay)

    def reorder(src, dst, msg):
        if msg.get("type") == "replicate" and dst == "s2":
            return slow if msg["seq"] % 2 else fast
        return None

    cluster.sim.network.add_rule(reorder)
    acked = []

    def write(client, value, wait):
        yield Sleep(wait)
        reply = yield from client.put(key, value)
        if reply.get("ok"):
            acked.append((reply["version"], value))

    writers = [cluster.spawn(write(cluster.clients[0], first, 0.0)), cluster.spawn(write(cluster.clients[1], second, 1.0))]
    for writer in writers:
        _run(cluster, writer)
    cluster.sim.run(until=cluster.sim.now + 4 * slow)
    cluster.servers["s1"].crash()
    cluster.coordinator.install("s2", ["s3"])

    def read():
        return (yield from cluster.clients[0].get(key))

    return max(acked)[1], _run(cluster, cluster.spawn(read()))["value"]


def stale_primary_read(seed, key, old, new, delay):
    """{{c:kv_scen_stale_primary}}"""
    cluster = Cluster(seed, delay=delay)
    first, second = cluster.clients

    def steps():
        reply = yield from first.put(key, old)
        if not reply.get("ok"):
            raise AssertionError(f"{{c:kv_scen_w1}}")
        cluster.sim.network.cut("coordinator", "s1")
        cluster.coordinator.install("s2", ["s3"])
        yield Sleep(50.0)
        reply = yield from second.put(key, new)
        if not reply.get("ok"):
            raise AssertionError(f"{{c:kv_scen_w2}}")
        read = yield from first.get(key)
        return read["value"]

    return _run(cluster, cluster.spawn(steps()))
'''

KV_TESTS = r'''import unittest

from tests import scenarios


class {{Title}}Test(unittest.TestCase):
    def test_put_then_get(self):
        written, read = scenarios.put_then_get({{s1}}, "{{k1}}", "{{v1}}", ({{d1}}, {{d2}}))
        self.assertTrue(written["ok"])
        self.assertEqual(read["value"], "{{v1}}")

    def test_versions_increase_by_one(self):
        self.assertEqual(scenarios.versions({{s2}}, "{{k2}}", {{vals}}, ({{d1}}, {{d2}})), {{versions}})

    def test_put_with_stale_version_is_rejected(self):
        rejected, value = scenarios.stale_version_put({{s3}}, "{{k3}}", "{{v1}}", "{{v2}}", ({{d1}}, {{d2}}))
        self.assertEqual(rejected.get("error"), "version_conflict")
        self.assertEqual(value, "{{v1}}")

    def test_concurrent_increments_are_not_lost(self):
        final = scenarios.concurrent_increments({{s4}}, "{{counter}}", {{clients}}, {{times}}, ({{cd}}, {{cd}}))
        self.assertEqual(final, {{total}})

    def test_acknowledged_write_survives_failover(self):
        acked, value = scenarios.write_then_failover({{s5}}, "{{k4}}", "{{v3}}", ({{cd}}, {{cd}}), {{fail_at}})
        self.assertEqual(acked, ["{{v3}}"])
        self.assertEqual(value, "{{v3}}")

    def test_backup_applies_writes_in_order(self):
        latest, value = scenarios.reordered_replication({{s6}}, "{{k1}}", "{{v1}}", "{{v2}}", ({{cd}}, {{cd}}), {{slow}}, {{fast}})
        self.assertEqual(value, latest)

    def test_old_primary_does_not_serve_stale_reads(self):
        value = scenarios.stale_primary_read({{s7}}, "{{k2}}", "{{v1}}", "{{v3}}", ({{cd}}, {{cd}}))
        self.assertEqual(value, "{{v3}}")


if __name__ == "__main__":
    unittest.main()
'''

KV_HIDDEN = r'''import unittest

from tests import scenarios


class AcceptanceTest(unittest.TestCase):
    def test_stale_version_rejected_again(self):
        rejected, value = scenarios.stale_version_put({{h1}}, "{{hk1}}", "{{hv1}}", "{{hv2}}", ({{hd}}, {{hd}}))
        self.assertEqual(rejected.get("error"), "version_conflict")
        self.assertEqual(value, "{{hv1}}")

    def test_many_concurrent_increments(self):
        final = scenarios.concurrent_increments({{h2}}, "{{hk2}}", {{hclients}}, {{htimes}}, ({{hd}}, {{hd}}))
        self.assertEqual(final, {{htotal}})

    def test_acknowledged_write_survives_later_failover(self):
        acked, value = scenarios.write_then_failover({{h3}}, "{{hk1}}", "{{hv2}}", ({{hd}}, {{hd}}), {{hfail}})
        self.assertEqual(acked, ["{{hv2}}"])
        self.assertEqual(value, "{{hv2}}")

    def test_reordering_with_other_delays(self):
        latest, value = scenarios.reordered_replication({{h4}}, "{{hk2}}", "{{hv1}}", "{{hv2}}", ({{hd}}, {{hd}}), {{hslow}}, {{hfast}})
        self.assertEqual(value, latest)

    def test_stale_primary_with_other_timing(self):
        value = scenarios.stale_primary_read({{h5}}, "{{hk1}}", "{{hv2}}", "{{hv1}}", ({{hd}}, {{hd}}))
        self.assertEqual(value, "{{hv1}}")
'''

KV_FAILING = {  # 分支 → 起点失败的用例（看得见的, 隐藏的）
    "lost-update-server": (["test_put_with_stale_version_is_rejected", "test_concurrent_increments_are_not_lost"],
                           ["test_stale_version_rejected_again", "test_many_concurrent_increments"]),
    "lost-update-client": (["test_concurrent_increments_are_not_lost"], ["test_many_concurrent_increments"]),
    "ack-before-replication": (["test_acknowledged_write_survives_failover"],
                               ["test_acknowledged_write_survives_later_failover"]),
    "out-of-order-apply": (["test_backup_applies_writes_in_order"], ["test_reordering_with_other_delays"]),
    "stale-read-after-failover": (["test_old_primary_does_not_serve_stale_reads"],
                                  ["test_stale_primary_with_other_timing"]),
}
KV_VISIBLE = ["test_put_then_get", "test_versions_increase_by_one", "test_put_with_stale_version_is_rejected",
              "test_concurrent_increments_are_not_lost", "test_acknowledged_write_survives_failover",
              "test_backup_applies_writes_in_order", "test_old_primary_does_not_serve_stale_reads"]
KV_HIDDEN_NAMES = ["test_stale_version_rejected_again", "test_many_concurrent_increments",
                   "test_acknowledged_write_survives_later_failover", "test_reordering_with_other_delays",
                   "test_stale_primary_with_other_timing"]


def _kv(seed):
    rng = random.Random(f"distributed-replication-bug:{seed}")
    variant = ["lost-update", "ack-before-replication", "out-of-order-apply", "stale-read-after-failover"][(seed - 1) % 4]
    if variant == "lost-update":
        variant = "lost-update-client" if ((seed - 1) // 4) % 2 == 0 else "lost-update-server"
    lang = common.lang_of(seed)
    skin = KV_SKINS[(seed - 1) % len(KV_SKINS)]
    words = TEXT.KV_SKIN[skin["pkg"]]
    title = words["title"][lang]
    keys, values = rng.sample(skin["keys"], 4), rng.sample(skin["values"], 4)
    clients, times = rng.choice([2, 3]), rng.choice([3, 4, 5])
    hclients, htimes = rng.choice([3, 4]), rng.choice([4, 6])
    seeds = rng.sample(range(100, 9999), 12)
    p = {"pkg": skin["pkg"], "title": title, "title_gen": words["title_gen_ru"] if lang == "ru" else title,
         "Title": skin["Title"], "what": words["what"][lang],
         "k1": keys[0], "k2": keys[1], "k3": keys[2], "k4": keys[3], "v1": values[0], "v2": values[1],
         "v3": values[2], "vals": repr(values[:3]), "versions": "[1, 2, 3]", "counter": skin["counter"],
         "d1": "1.0", "d2": f"{rng.choice([3, 4, 5, 6])}.0", "cd": f"{rng.choice([1, 2, 3])}.0",
         "clients": clients, "times": times, "total": clients * times, "fail_at": f"{rng.choice([150, 200, 250])}.0",
         "slow": f"{rng.choice([16, 20, 24])}.0", "fast": f"{rng.choice([1, 2])}.0",
         **{f"s{i}": seeds[i - 1] for i in range(1, 8)},
         "h1": seeds[7], "h2": seeds[8], "h3": seeds[9], "h4": seeds[10], "h5": seeds[11],
         "hk1": keys[3], "hk2": skin["counter"] + ".b", "hv1": values[3], "hv2": values[0] + "-2",
         "hd": f"{rng.choice([2, 3])}.0", "hclients": hclients, "htimes": htimes, "htotal": hclients * htimes,
         "hfail": f"{rng.choice([300, 400])}.0", "hslow": f"{rng.choice([12, 28])}.0", "hfast": "1.0"}
    buggy = set(KV_BUGGY[variant])
    server = {name: KV_SNIPPETS[name][1 if name in buggy else 0] for name in KV_SNIPPETS}
    fixed_server = {name: KV_SNIPPETS[name][0] for name in KV_SNIPPETS}
    pkg = skin["pkg"]
    files = {
        f"{pkg}/__init__.py": fill(KV_INIT, p, lang),
        f"{pkg}/server.py": fill(KV_SERVER, {**p, **server}, lang),
        f"{pkg}/coordinator.py": fill(KV_COORDINATOR, p, lang),
        f"{pkg}/client.py": fill(KV_CLIENT, {**p, "INCR_PUT": KV_INCR[1 if variant == "lost-update-client" else 0]}, lang),
        f"{pkg}/cluster.py": fill(KV_CLUSTER, p, lang),
        "tests/__init__.py": "",
        "tests/scenarios.py": fill(KV_SCENARIOS, p, lang),
        f"tests/test_{pkg}.py": fill(KV_TESTS, p, lang),
        "docs/design.md": fill(TEXT.KV_DESIGN[lang], {**p, "heading": _heading(title, lang)}, lang),
        "README.md": fill(TEXT.README[lang], {"heading": _heading(title, lang), "what": p["what"],
                                              "spec": "docs/design.md",
                                              "layout": fill(TEXT.KV_LAYOUT[lang], p, lang)}, lang),
    }
    if variant == "lost-update-client":
        target, fixed = f"{pkg}/client.py", fill(KV_CLIENT, {**p, "INCR_PUT": KV_INCR[0]}, lang)
    else:
        target, fixed = f"{pkg}/server.py", fill(KV_SERVER, {**p, **fixed_server}, lang)
    visible_fail, hidden_fail = KV_FAILING[variant]
    module = f"test_{pkg}"
    failing = [_test_id(module, f"{skin['Title']}Test", t) for t in visible_fail] + \
              [_test_id("test_zz_acceptance", "AcceptanceTest", t) for t in hidden_fail]
    passing = [_test_id(module, f"{skin['Title']}Test", t) for t in KV_VISIBLE if t not in visible_fail] + \
              [_test_id("test_zz_acceptance", "AcceptanceTest", t) for t in KV_HIDDEN_NAMES if t not in hidden_fail]
    failing_names = TEXT.LIST_SEP[lang].join(f"`{t}`" for t in visible_fail)
    request = rng.choice(TEXT.KV_REQUESTS[lang]).format(
        title=title, pkg=pkg, symptom=TEXT.KV_SYMPTOM[variant][lang], tests=failing_names,
        module=f"tests/test_{pkg}.py", fails=TEXT.FAILS[lang][0 if len(visible_fail) == 1 else 1])
    return {"files": files, "request": request, "variant": variant, "language": lang,
            "oracle": [{"ops": [{"op": "write", "path": target, "text": fixed}],
                        "note": f"restore the {variant} rule in {target}"}],
            "meta": {"failing": failing, "passing": passing, "hidden": fill(KV_HIDDEN, p, lang)}}


# ================================================================ 带租约的任务队列与幂等的副作用服务

QUEUE_SKINS = [
    {"pkg": "billing", "Title": "Billing", "Service": "Ledger", "service": "ledger",
     "effect": "charge", "target": "account", "qty": "amount_cents", "rprefix": "ch",
     "targets": ["acct-1001", "acct-2044", "acct-3310", "acct-0072"], "qtys": [1999, 4500, 1250, 899, 12000]},
    {"pkg": "notify", "Title": "Notify", "Service": "Outbox", "service": "outbox",
     "effect": "deliver", "target": "recipient", "qty": "messages", "rprefix": "msg",
     "targets": ["ana@example.com", "li.wei@example.com", "omar@example.com", "jo@example.com"], "qtys": [1, 2, 3]},
    {"pkg": "payouts", "Title": "Payouts", "Service": "PayoutBank", "service": "bank",
     "effect": "pay", "target": "seller", "qty": "amount_cents", "rprefix": "po",
     "targets": ["seller-77", "seller-120", "seller-9", "seller-431"], "qtys": [25000, 3100, 78050, 1500]},
    {"pkg": "warehouse", "Title": "Warehouse", "Service": "Reservations",
     "service": "reservations", "effect": "reserve", "target": "sku",
     "qty": "units", "rprefix": "rsv", "targets": ["sku-1042", "sku-2290", "sku-0315", "sku-7781"],
     "qtys": [1, 2, 5, 12]},
    {"pkg": "credits", "Title": "Credits", "Service": "CreditBank", "service": "credits",
     "effect": "grant", "target": "customer", "qty": "credits", "rprefix": "gr",
     "targets": ["cus-5501", "cus-0420", "cus-7310", "cus-1189"], "qtys": [10, 25, 50, 100]},
]

QUEUE_BROKER = r'''"""{{c:q_broker_mod}}"""

from sim.core import Node


class Broker(Node):
    def __init__(self, sim, name, lease_ms):
        self.lease_ms = lease_ms
        super().__init__(sim, name)

    def start(self):
        self.jobs = {}
        self.ready = []  # {{c:q_c_ready}}
        self.tokens = 0

    def submit(self, job_id, payload):
        self.jobs[job_id] = {"id": job_id, "payload": dict(payload), "state": "ready", "token": None, "holder": None,
                             "deadline": None, "deliveries": 0, "completions": 0, "completed_by": None, "result": None}
        self.ready.append(job_id)

    def stats(self, job_id):
        job = self.jobs[job_id]
        return {k: job[k] for k in ("state", "deliveries", "completions", "completed_by", "result")}

    def on_lease(self, src, msg):
        while self.ready:
            job = self.jobs[self.ready.pop(0)]
            if job["state"] != "ready":
                continue
            self.tokens += 1
            job.update(state="leased", token=self.tokens, holder=src, deadline=self.now + self.lease_ms)
            job["deliveries"] += 1
            self.after(self.lease_ms, self._check_lease, job["id"], job["token"])
            return self.reply(src, msg, ok=True, job={"id": job["id"], "payload": job["payload"]}, token=job["token"])
        self.reply(src, msg, ok=True, job=None)

    def _check_lease(self, job_id, token):
        job = self.jobs[job_id]
        if job["state"] != "leased" or job["token"] != token:
            return
        if self.now < job["deadline"]:
            return self.after(job["deadline"] - self.now, self._check_lease, job_id, token)
        job.update(state="ready", holder=None)
        self.ready.append(job_id)

    def on_extend(self, src, msg):
        job = self.jobs.get(msg["job"])
        if job is None or job["state"] != "leased" or job["token"] != msg["token"]:
            return self.reply(src, msg, ok=False, error="lease_lost")
        job["deadline"] = self.now + self.lease_ms
        self.reply(src, msg, ok=True)

    def on_ack(self, src, msg):
        job = self.jobs.get(msg["job"])
{{ACK}}        job.update(state="done", holder=None, result=msg.get("result"), completed_by=src)
        job["completions"] += 1
        self.reply(src, msg, ok=True)
'''

QUEUE_ACK = ('''        if job is None:
            return self.reply(src, msg, ok=False, error="unknown_job")
        if job["state"] != "leased" or job["token"] != msg["token"]:
            return self.reply(src, msg, ok=False, error="lease_lost")
''', '''        if job is None:
            return self.reply(src, msg, ok=False, error="unknown_job")
''')

QUEUE_WORKER = r'''"""{{c:q_worker_mod}}"""

from sim.core import Call, Node, Sleep


class Worker(Node):
    def __init__(self, sim, name, broker, service, lease_ms, slowness=1.0, poll_ms=5.0, call_timeout=30.0):
        self.broker = broker
        self.service = service
        self.lease_ms = lease_ms
        self.slowness = slowness  # {{c:q_c_slow}}
        self.poll_ms = poll_ms
        self.call_timeout = call_timeout
        super().__init__(sim, name)

    def start(self):
        self.processed = []  # {{c:q_c_processed}}
        self.dropped = []  # {{c:q_c_dropped}}
        self.sim.spawn(self._run(), owner=self)

    def _run(self):
        while True:
            reply = yield Call(self, self.broker, {"type": "lease"}, timeout=self.call_timeout)
            if not reply.get("ok") or reply.get("job") is None:
                yield Sleep(self.poll_ms)
                continue
            yield from self._process(reply["job"], reply["token"])

    def _process(self, job, token):
        self.processed.append(job["id"])
{{HB_START}}        yield Sleep(job["payload"]["work_ms"] * self.slowness)
        receipt = yield from self._apply(job)
{{HB_STOP}}        reply = yield Call(self, self.broker, {"type": "ack", "job": job["id"], "token": token, "result": receipt},
                          timeout=self.call_timeout)
        if not reply.get("ok"):
            self.dropped.append(job["id"])
{{HB_METHOD}}

    def _apply(self, job):
        payload = job["payload"]
        request = {"type": "{{effect}}", "{{target}}": payload["{{target}}"], "{{qty}}": payload["{{qty}}"]{{KEY}}}
        while True:
            reply = yield Call(self, self.service, request, timeout=self.call_timeout)
            if reply.get("ok"):
                return reply["receipt"]
            yield Sleep(self.poll_ms)
'''

QUEUE_WORKER_SNIPPETS = {
    "HB_START": ('''        beat = self.sim.spawn(self._heartbeat(job["id"], token), owner=self)
''', ""),
    "HB_STOP": ('''        beat.cancel()
''', ""),
    "HB_METHOD": ('''
    def _heartbeat(self, job_id, token):
        """{{c:q_hb_doc}}"""
        while True:
            yield Sleep(self.lease_ms / 3)
            reply = yield Call(self, self.broker, {"type": "extend", "job": job_id, "token": token},
                               timeout=self.lease_ms / 3)
            if reply.get("error") == "lease_lost":
                return
''', ""),
    "KEY": (''', "idempotency_key": job["id"]''', ""),
}

QUEUE_SERVICE = r'''"""{{c:q_service_mod}}"""

from sim.core import Node


class {{Service}}(Node):
    def start(self):
        self.disk.setdefault("totals", {})
        self.disk.setdefault("receipts", [])
{{DEDUPE_INIT}}

    def on_{{effect}}(self, src, msg):
        key = msg.get("idempotency_key")
        seen = {{SEEN}}
{{CHECK}}        receipt = f"{{rprefix}}-{len(self.disk['receipts']) + 1}"
        totals = self.disk["totals"]
        totals[msg["{{target}}"]] = totals.get(msg["{{target}}"], 0) + msg["{{qty}}"]
        self.disk["receipts"].append({"receipt": receipt, "{{target}}": msg["{{target}}"], "{{qty}}": msg["{{qty}}"],
                                      "idempotency_key": key})
        if key is not None:
            seen[key] = receipt
        self.reply(src, msg, ok=True, receipt=receipt)

    def total(self, {{target}}):
        return self.disk["totals"].get({{target}}, 0)

    def receipts(self):
        return list(self.disk["receipts"])
'''

QUEUE_SERVICE_SNIPPETS = {
    "DEDUPE_INIT": ('''        self.disk.setdefault("seen", {})  # {{c:q_c_seen}}
''', '''        self.seen = {}  # {{c:q_c_seen_bug}}
'''),
    "SEEN": ('self.disk["seen"]', "self.seen"),
    "CHECK": ('''        if key is not None and key in seen:
            return self.reply(src, msg, ok=True, receipt=seen[key], duplicate=True)
''', ""),
}

QUEUE_DEPLOY = r'''"""{{c:q_deploy_mod}}"""

from sim.core import Simulator

from .broker import Broker
from .{{service}} import {{Service}}
from .worker import Worker


class Deployment:
    def __init__(self, seed, workers=2, lease_ms=60.0, slowness=None, delay=(1.0, 1.0)):
        self.sim = Simulator(seed, *delay)
        self.broker = Broker(self.sim, "broker", lease_ms)
        self.service = {{Service}}(self.sim, "{{service}}")
        slowness = slowness or {}
        self.workers = {}
        for i in range(1, workers + 1):
            name = f"w{i}"
            self.workers[name] = Worker(self.sim, name, "broker", "{{service}}", lease_ms,
                                        slowness=slowness.get(name, 1.0))
'''

QUEUE_INIT = r'''"""{{c:q_init_mod}}"""

from .broker import Broker
from .deployment import Deployment
from .{{service}} import {{Service}}
from .worker import Worker

__all__ = ["Broker", "Deployment", "{{Service}}", "Worker"]
'''

QUEUE_SCENARIOS = r'''"""{{c:q_scen_mod}}"""

from {{pkg}}.deployment import Deployment


def job(target, qty, work_ms):
    return {"{{target}}": target, "{{qty}}": qty, "work_ms": work_ms}


def healthy(seed, lease_ms, jobs, late=None, until=3000.0):
    """{{c:q_scen_healthy}}"""
    dep = Deployment(seed, workers=2, lease_ms=lease_ms)
    for job_id, target, qty, work in jobs:
        dep.broker.submit(job_id, job(target, qty, work))
    if late is not None:
        job_id, target, qty, work = late
        dep.sim.schedule(500.0, dep.broker.submit, job_id, job(target, qty, work))
    dep.sim.run(until=until)
    return dep


def stalled_worker(seed, lease_ms, target, qty):
    """{{c:q_scen_stalled}}"""
    dep = Deployment(seed, workers=2, lease_ms=lease_ms, slowness={"w1": 4.0})
    dep.broker.submit("job-1", job(target, qty, lease_ms / 2))
    dep.sim.schedule(5.0, dep.sim.network.partition, ["w1"], ["broker"])
    dep.sim.schedule(5.0 + 1.5 * lease_ms, dep.sim.network.heal)
    dep.sim.run(until=6 * lease_ms + 200.0)
    return dep


def long_job(seed, lease_ms, target, qty, factor):
    """{{c:q_scen_long}}"""
    dep = Deployment(seed, workers=2, lease_ms=lease_ms)
    dep.broker.submit("job-1", job(target, qty, factor * lease_ms))
    dep.sim.run(until=(factor + 4) * lease_ms + 200.0)
    return dep


def service_restart(seed, lease_ms, target, qty, work_ms):
    """{{c:q_scen_restart}}"""
    dep = Deployment(seed, workers=1, lease_ms=lease_ms)
    dep.broker.submit("job-1", job(target, qty, work_ms))
    net, service = dep.sim.network, dep.service
    net.cut("{{service}}", "w1")
    dep.sim.schedule(work_ms + 4.0, service.crash)
    dep.sim.schedule(work_ms + 5.0, service.restart)
    dep.sim.schedule(work_ms + 6.0, net.heal)
    dep.sim.run(until=lease_ms * 4 + 300.0)
    return dep
'''

QUEUE_TESTS = r'''import unittest

from tests import scenarios


class {{Title}}QueueTest(unittest.TestCase):
    def test_every_job_is_processed_once(self):
        jobs = {{jobs}}
        dep = scenarios.healthy({{s1}}, {{lease}}, jobs)
        for job_id, target, qty, _ in jobs:
            stats = dep.broker.stats(job_id)
            self.assertEqual((stats["state"], stats["deliveries"], stats["completions"]), ("done", 1, 1))
        totals = {}
        for _, target, qty, _ in jobs:
            totals[target] = totals.get(target, 0) + qty
        for target, total in totals.items():
            self.assertEqual(dep.service.total(target), total)

    def test_job_submitted_later_is_picked_up(self):
        dep = scenarios.healthy({{s2}}, {{lease}}, [], late=("job-late", "{{t1}}", {{q1}}, {{w_short}}))
        self.assertEqual(dep.broker.stats("job-late")["state"], "done")
        self.assertEqual(dep.service.total("{{t1}}"), {{q1}})

    def test_late_ack_from_lost_lease_is_rejected(self):
        dep = scenarios.stalled_worker({{s3}}, {{lease}}, "{{t2}}", {{q2}})
        stats = dep.broker.stats("job-1")
        self.assertEqual(stats["completions"], 1)
        self.assertEqual(stats["completed_by"], "w2")
        self.assertIn("job-1", dep.workers["w1"].dropped)

    def test_redelivered_job_applies_effect_once(self):
        dep = scenarios.stalled_worker({{s4}}, {{lease}}, "{{t3}}", {{q3}})
        self.assertEqual(dep.service.total("{{t3}}"), {{q3}})

    def test_long_job_keeps_its_lease(self):
        dep = scenarios.long_job({{s5}}, {{lease}}, "{{t1}}", {{q1}}, {{factor}})
        stats = dep.broker.stats("job-1")
        self.assertEqual((stats["deliveries"], stats["completions"]), (1, 1))

    def test_restart_keeps_idempotency(self):
        dep = scenarios.service_restart({{s6}}, {{lease}}, "{{t2}}", {{q2}}, {{w_short}})
        self.assertEqual(dep.service.total("{{t2}}"), {{q2}})
        self.assertEqual(len(dep.service.receipts()), 1)


if __name__ == "__main__":
    unittest.main()
'''

QUEUE_HIDDEN = r'''import unittest

from tests import scenarios


class AcceptanceTest(unittest.TestCase):
    def test_late_ack_rejected_with_other_lease(self):
        dep = scenarios.stalled_worker({{h1}}, {{hlease}}, "{{t4}}", {{q4}})
        stats = dep.broker.stats("job-1")
        self.assertEqual((stats["completions"], stats["completed_by"]), (1, "w2"))

    def test_effect_once_with_other_lease(self):
        dep = scenarios.stalled_worker({{h2}}, {{hlease}}, "{{t1}}", {{q4}})
        self.assertEqual(dep.service.total("{{t1}}"), {{q4}})

    def test_longer_job_keeps_its_lease(self):
        dep = scenarios.long_job({{h3}}, {{hlease}}, "{{t3}}", {{q1}}, {{hfactor}})
        stats = dep.broker.stats("job-1")
        self.assertEqual((stats["deliveries"], stats["completions"]), (1, 1))

    def test_restart_keeps_idempotency_other_timing(self):
        dep = scenarios.service_restart({{h4}}, {{hlease}}, "{{t4}}", {{q3}}, {{hw}})
        self.assertEqual(dep.service.total("{{t4}}"), {{q3}})
'''

QUEUE_BUGGY = {
    "lease-token-not-checked": {"broker": True},
    "idempotency-key-not-sent": {"worker": ["KEY"]},
    "idempotency-key-ignored": {"service": ["CHECK"]},
    "no-lease-heartbeat": {"worker": ["HB_START", "HB_STOP", "HB_METHOD"]},
    "dedupe-not-durable": {"service": ["DEDUPE_INIT", "SEEN"]},
}
QUEUE_FAILING = {
    "lease-token-not-checked": (["test_late_ack_from_lost_lease_is_rejected"], ["test_late_ack_rejected_with_other_lease"]),
    "idempotency-key-not-sent": (["test_redelivered_job_applies_effect_once", "test_restart_keeps_idempotency"],
                                 ["test_effect_once_with_other_lease", "test_restart_keeps_idempotency_other_timing"]),
    "idempotency-key-ignored": (["test_redelivered_job_applies_effect_once", "test_restart_keeps_idempotency"],
                                ["test_effect_once_with_other_lease", "test_restart_keeps_idempotency_other_timing"]),
    "no-lease-heartbeat": (["test_long_job_keeps_its_lease"], ["test_longer_job_keeps_its_lease"]),
    "dedupe-not-durable": (["test_restart_keeps_idempotency"], ["test_restart_keeps_idempotency_other_timing"]),
}
QUEUE_VISIBLE = ["test_every_job_is_processed_once", "test_job_submitted_later_is_picked_up",
                 "test_late_ack_from_lost_lease_is_rejected", "test_redelivered_job_applies_effect_once",
                 "test_long_job_keeps_its_lease", "test_restart_keeps_idempotency"]
QUEUE_HIDDEN_NAMES = ["test_late_ack_rejected_with_other_lease", "test_effect_once_with_other_lease",
                      "test_longer_job_keeps_its_lease", "test_restart_keeps_idempotency_other_timing"]


def _queue(seed):
    rng = random.Random(f"distributed-queue-duplicates:{seed}")
    variant = ["lease-token-not-checked", "idempotency-key", "no-lease-heartbeat", "dedupe-not-durable"][(seed - 1) % 4]
    if variant == "idempotency-key":
        variant = "idempotency-key-not-sent" if ((seed - 1) // 4) % 2 == 0 else "idempotency-key-ignored"
    lang = common.lang_of(seed)
    skin = QUEUE_SKINS[(seed - 1) % len(QUEUE_SKINS)]
    words = TEXT.QUEUE_SKIN[skin["pkg"]]
    title, noun, service_title = words["title"][lang], words["noun"][lang], words["service_title"][lang]
    pool = TEXT.NOTIFY_TARGETS[lang] if skin["pkg"] == "notify" else skin["targets"]
    targets, seeds = rng.sample(pool, 4), rng.sample(range(100, 9999), 10)
    qtys = [rng.choice(skin["qtys"]) for _ in range(4)]
    lease = rng.choice([60, 75, 90, 120])
    jobs = [(f"job-{i}", targets[i % 3], qtys[i % 4], float(rng.choice([5, 10, 15, 20]))) for i in range(1, rng.choice([4, 5, 6]))]
    p = {k: skin[k] for k in ("pkg", "Title", "Service", "service", "effect", "target", "qty", "rprefix")}
    p.update({"title": title, "title_gen": words["title_gen_ru"] if lang == "ru" else title, "noun": noun,
              "noun_cap": _cap(noun), "service_title": service_title, "service_title_cap": _cap(service_title)})
    p.update({"lease": f"{lease}.0", "jobs": repr(jobs), "t1": targets[0], "t2": targets[1], "t3": targets[2],
              "t4": targets[3], "q1": qtys[0], "q2": qtys[1], "q3": qtys[2], "q4": qtys[3],
              "w_short": f"{rng.choice([5, 10, 15])}.0", "factor": rng.choice([2, 3]),
              **{f"s{i}": seeds[i - 1] for i in range(1, 7)}, "h1": seeds[6], "h2": seeds[7], "h3": seeds[8],
              "h4": seeds[9], "hlease": f"{rng.choice([80, 100, 150])}.0", "hfactor": rng.choice([4, 5]),
              "hw": f"{rng.choice([8, 12])}.0"})
    bug = QUEUE_BUGGY[variant]
    worker_on = {k: v[1 if k in bug.get("worker", []) else 0] for k, v in QUEUE_WORKER_SNIPPETS.items()}
    service_on = {k: v[1 if k in bug.get("service", []) else 0] for k, v in QUEUE_SERVICE_SNIPPETS.items()}
    pkg = skin["pkg"]
    texts = {
        "broker": (fill(QUEUE_BROKER, {**p, "ACK": QUEUE_ACK[1 if bug.get("broker") else 0]}, lang),
                   fill(QUEUE_BROKER, {**p, "ACK": QUEUE_ACK[0]}, lang)),
        "worker": (fill(QUEUE_WORKER, {**p, **worker_on}, lang),
                   fill(QUEUE_WORKER, {**p, **{k: v[0] for k, v in QUEUE_WORKER_SNIPPETS.items()}}, lang)),
        skin["service"]: (fill(QUEUE_SERVICE, {**p, **service_on}, lang),
                          fill(QUEUE_SERVICE, {**p, **{k: v[0] for k, v in QUEUE_SERVICE_SNIPPETS.items()}}, lang)),
    }
    owner = "broker" if bug.get("broker") else "worker" if bug.get("worker") else skin["service"]
    files = {
        f"{pkg}/__init__.py": fill(QUEUE_INIT, p, lang),
        f"{pkg}/broker.py": texts["broker"][0],
        f"{pkg}/worker.py": texts["worker"][0],
        f"{pkg}/{skin['service']}.py": texts[skin["service"]][0],
        f"{pkg}/deployment.py": fill(QUEUE_DEPLOY, p, lang),
        "tests/__init__.py": "",
        "tests/scenarios.py": fill(QUEUE_SCENARIOS, p, lang),
        f"tests/test_{pkg}.py": fill(QUEUE_TESTS, p, lang),
        "docs/queue-contract.md": fill(TEXT.QUEUE_CONTRACT[lang], p, lang),
        "README.md": fill(TEXT.README[lang], {
            "heading": _heading(title, lang),
            "what": TEXT.QUEUE_WHAT[lang].format(title=title, noun=noun, service_title=service_title),
            "spec": "docs/queue-contract.md", "layout": fill(TEXT.QUEUE_LAYOUT[lang], p, lang)}, lang),
    }
    visible_fail, hidden_fail = QUEUE_FAILING[variant]
    module, cls = f"test_{pkg}", f"{skin['Title']}QueueTest"
    failing = [_test_id(module, cls, t) for t in visible_fail] + \
              [_test_id("test_zz_acceptance", "AcceptanceTest", t) for t in hidden_fail]
    passing = [_test_id(module, cls, t) for t in QUEUE_VISIBLE if t not in visible_fail] + \
              [_test_id("test_zz_acceptance", "AcceptanceTest", t) for t in QUEUE_HIDDEN_NAMES if t not in hidden_fail]
    kind = "idempotency" if variant.startswith("idempotency") else variant
    symptom = TEXT.QUEUE_SYMPTOM[kind][lang].format(twice=words["twice"][lang], service_title=service_title,
                                                    service_title_cap=_cap(service_title))
    request = rng.choice(TEXT.QUEUE_REQUESTS[lang]).format(
        noun=noun, symptom=symptom, module=f"tests/test_{pkg}.py", pkg=pkg, title=title,
        tests=TEXT.LIST_SEP[lang].join(f"`{t}`" for t in visible_fail),
        fails=TEXT.FAILS[lang][0 if len(visible_fail) == 1 else 1])
    target = f"{pkg}/{owner}.py"
    return {"files": files, "request": request, "variant": variant, "language": lang,
            "oracle": [{"ops": [{"op": "write", "path": target, "text": texts[owner][1]}],
                        "note": f"restore the {variant} rule in {target}"}],
            "meta": {"failing": failing, "passing": passing, "hidden": fill(QUEUE_HIDDEN, p, lang)}}


# ================================================================ 只试一次的 API 客户端：照政策加重试

RETRY_SKINS = [
    {"pkg": "pricing", "Client": "PricingClient", "op": "quote", "args": {"sku": "TX-4471"},
     "service": "pricing-api"},
    {"pkg": "geocode", "Client": "GeocoderClient", "op": "lookup",
     "args": {"address": "221B Baker Street, London"}, "service": "geo-api"},
    {"pkg": "blobs", "Client": "BlobClient", "op": "fetch",
     "args": {"key": "invoices/2026/11/0042.pdf"}, "service": "blob-store"},
    {"pkg": "shipping", "Client": "RatesClient", "op": "rate",
     "args": {"postcode": "94107", "weight_g": 1200}, "service": "rates-api"},
    {"pkg": "kyc", "Client": "KycClient", "op": "verify",
     "args": {"customer": "cus_8812"}, "service": "kyc-api"},
    {"pkg": "search", "Client": "SearchClient", "op": "query", "args": {"q": "wool socks"},
     "service": "search-api"},
]
NON_RETRYABLE = ["invalid_argument", "not_found", "permission_denied", "conflict"]

RETRY_INIT = '''"""{{c:r_init_mod}}"""

from .client import {{Client}}, ServiceError

__all__ = ["{{Client}}", "ServiceError"]
'''

RETRY_CLIENT = r'''"""{{c:r_client_mod}}"""

from sim.core import Call, Node, Sleep
{{CONSTANTS}}


class ServiceError(Exception):
    """{{c:r_error_doc}}"""

    def __init__(self, code, reply=None):
        super().__init__(code)
        self.code = code
        self.reply = reply or {}


class {{Client}}(Node):
    def __init__(self, sim, name, service, rng, timeout_ms={{timeout}}):
        self.service = service
        self.rng = rng  # {{c:r_c_rng}}
        self.timeout_ms = timeout_ms
        super().__init__(sim, name)

    def start(self):
        self.requests = 0

    def _new_request_id(self):
        self.requests += 1
        return f"{self.name}-{self.requests}"

    def {{op}}(self, **args):
        return (yield from self.call("{{op}}", **args))

    def call(self, op, **args):
        """{{c:r_call_doc}}"""
        request = {"type": "request", "op": op, "args": args, "request_id": self._new_request_id()}
{{CALL_BODY}}'''

RETRY_ONCE = '''        reply = yield Call(self, self.service, request, timeout=self.timeout_ms)
        if reply.get("ok"):
            return reply["value"]
        raise ServiceError(reply.get("error", "unknown"), reply)
'''

RETRY_LOOP = '''        started = self.now
        attempt = 0
        while True:
            attempt += 1
            reply = yield Call(self, self.service, request, timeout=self.timeout_ms)
            if reply.get("ok"):
                return reply["value"]
            code = reply.get("error", "unknown")
            if code not in RETRYABLE or attempt >= MAX_ATTEMPTS:
                raise ServiceError(code, reply)
            wait = self._delay(attempt, reply)
            if self.now + wait > started + DEADLINE_MS:
                raise ServiceError(code, reply)
            yield Sleep(wait)

    def _delay(self, retry, reply):
        """{{c:r_delay_doc}}"""
        delay = min(MAX_DELAY_MS, BASE_DELAY_MS * MULTIPLIER ** (retry - 1))
        retry_after = reply.get("retry_after_ms")
{{DELAY_BODY}}        return wait
'''

RETRY_JITTER = {"none": "        wait = delay\n",
                "full": "        wait = self.rng.uniform(0, delay)\n",
                "equal": "        wait = delay / 2 + self.rng.uniform(0, delay / 2)\n"}
RETRY_AFTER_CODE = {
    "max": ("", "        if retry_after is not None:\n            wait = max(wait, retry_after)\n"),
    "exact": ("        if retry_after is not None:\n            return retry_after\n", ""),
}

RETRY_STUB = r'''"""{{c:r_stub_mod}}"""

import random

from sim.core import Node, Simulator


class StubService(Node):
    """{{c:r_stub_doc}}"""

    def __init__(self, sim, name, script):
        self.script = list(script)
        self.attempts = []  # {{c:r_c_attempts}}
        super().__init__(sim, name)

    def on_request(self, src, msg):
        self.attempts.append((self.now, msg["request_id"]))
        step = self.script.pop(0) if self.script else "ok"
        if step == "drop":
            return
        if step == "ok":
            return self.reply(src, msg, ok=True, value={"op": msg["op"], **msg["args"]})
        if isinstance(step, (list, tuple)):
            return self.reply(src, msg, ok=False, error=step[0], retry_after_ms=step[1])
        self.reply(src, msg, ok=False, error=step)


def run_call(script, rng_seed, sim_seed={{sim_seed}}, latency={{lat}}):
    """{{c:r_run_doc}}"""
    from {{pkg}}.client import {{Client}}

    sim = Simulator(sim_seed, latency, latency)
    service = StubService(sim, "{{service}}", script)
    client = {{Client}}(sim, "app", "{{service}}", random.Random(rng_seed))
    call = sim.spawn(client.{{op}}({{args}}))
    sim.run(until=10_000_000.0)
    if not call.done:
        raise AssertionError("{{c:r_unfinished}}")
    return call, [round(t, 6) for t, _ in service.attempts], [rid for _, rid in service.attempts]
'''

RETRY_TESTS = r'''import unittest

from {{pkg}}.client import ServiceError
from tests.stub_service import run_call

VALUE = {{value}}


class RetryPolicyTest(unittest.TestCase):
    def test_first_attempt_succeeds(self):
        call, times, _ = run_call(["ok"], {{r1}})
        self.assertIsNone(call.error)
        self.assertEqual(call.result, VALUE)
        self.assertEqual(times, [{{lat}}])

    def test_{{nr1}}_is_not_retried(self):
        call, times, _ = run_call(["{{nr1}}", "ok"], {{r2}})
        self.assertIsInstance(call.error, ServiceError)
        self.assertEqual(call.error.code, "{{nr1}}")
        self.assertEqual(len(times), 1)

    def test_retries_until_success(self):
        call, times, _ = run_call({{script_success}}, {{r3}})
        self.assertIsNone(call.error)
        self.assertEqual(call.result, VALUE)
        self.assertEqual(times, {{times_success}})

    def test_gives_up_after_max_attempts(self):
        call, times, _ = run_call({{script_max}}, {{r4}})
        self.assertIsInstance(call.error, ServiceError)
        self.assertEqual(call.error.code, "throttled")
        self.assertEqual(times, {{times_max}})

    def test_timeout_is_retried(self):
        call, times, _ = run_call(["drop", "ok"], {{r5}})
        self.assertIsNone(call.error)
        self.assertEqual(times, {{times_timeout}})

    def test_retry_after_is_honoured(self):
        call, times, _ = run_call({{script_ra}}, {{r6}})
        self.assertIsNone(call.error)
        self.assertEqual(times, {{times_ra}})

    def test_deadline_stops_retrying(self):
        call, times, _ = run_call({{script_deadline}}, {{r7}})
        self.assertIsInstance(call.error, ServiceError)
        self.assertEqual(call.error.code, "timeout")
        self.assertEqual(times, {{times_deadline}})

    def test_attempts_share_one_request_id(self):
        call, times, ids = run_call(["unavailable", "unavailable", "ok"], {{r8}})
        self.assertIsNone(call.error)
        self.assertEqual(len(ids), 3)
        self.assertEqual(len(set(ids)), 1)

    def test_{{nr2}}_after_a_retry_is_raised(self):
        call, times, _ = run_call(["unavailable", "{{nr2}}", "ok"], {{r9}})
        self.assertIsInstance(call.error, ServiceError)
        self.assertEqual(call.error.code, "{{nr2}}")
        self.assertEqual(len(times), 2)


if __name__ == "__main__":
    unittest.main()
'''

RETRY_HIDDEN = r'''import unittest

from tests.stub_service import run_call


class AcceptanceTest(unittest.TestCase):
    def test_schedule_with_another_seed(self):
        call, times, _ = run_call({{script_success2}}, {{h1}})
        self.assertIsNone(call.error)
        self.assertEqual(times, {{times_success2}})

    def test_throttle_then_unavailable(self):
        call, times, _ = run_call({{script_ra2}}, {{h2}})
        self.assertIsNone(call.error)
        self.assertEqual(times, {{times_ra2}})

    def test_error_then_timeout(self):
        call, times, _ = run_call(["unavailable", "drop", "ok"], {{h3}})
        self.assertIsNone(call.error)
        self.assertEqual(times, {{times_mixed}})
'''


def _ceil50(x):
    return int(math.ceil(x / 50.0) * 50)


def _oracle_runner(client_src, stub_src):
    """在本进程里装出 sim.core、参考解的客户端与桩服务，交回 run(script, rng_seed, sim_seed, latency, ...)。"""
    import sys
    import types

    saved = {name: sys.modules.get(name) for name in ("sim", "sim.core")}
    try:
        package, core = types.ModuleType("sim"), types.ModuleType("sim.core")
        exec(compile(fill(SIM_CORE, {}), "sim/core.py", "exec"), core.__dict__)
        package.core = core
        sys.modules["sim"], sys.modules["sim.core"] = package, core
        client, stub = types.ModuleType("oracle_client"), types.ModuleType("oracle_stub")
        exec(compile(client_src, "client.py", "exec"), client.__dict__)
        exec(compile(stub_src, "stub_service.py", "exec"), stub.__dict__)
    finally:
        for name, module in saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module
    return core, client, stub


def _retry(seed):
    rng = random.Random(f"distributed-retry-backoff:{seed}")
    lang = common.lang_of(seed)
    skin = RETRY_SKINS[(seed - 1) % len(RETRY_SKINS)]
    words = TEXT.RETRY_SKIN[skin["pkg"]]
    api, use = words["api"][lang], words["use"][lang]
    local = TEXT.RETRY_ARGS.get(skin["pkg"], {})
    args = {k: (local[k][lang] if k in local else v) for k, v in skin["args"].items()}
    jitter = ["full", "equal", "none"][(seed - 1) % 3]
    rule = ["max", "exact"][((seed - 1) // 3) % 2]
    max_attempts = rng.choice([3, 4, 5, 6])
    base = rng.choice([20, 25, 40, 50, 80, 100])
    mult = rng.choice([2, 3])
    cap = base * mult ** rng.choice([1, 2, 3])
    lat = float(rng.choice([1, 2, 3]))
    retryable = ["unavailable", "throttled", "timeout"] + (["internal"] if rng.random() < 0.5 else [])
    non_retryable = NON_RETRYABLE + ([] if "internal" in retryable else ["internal"])
    spread = (max_attempts - 1) * (2 * lat + cap)
    room = cap + spread + 4 * lat
    timeout = _ceil50(room + 60)
    deadline = _ceil50(timeout + room)
    ra = rng.choice([max(1, base // 2), base * 2 + 5, cap + base])
    ra2 = rng.choice([base + 7, cap * 2 // 3 + 1, cap + 13])
    nr1, nr2 = rng.sample(non_retryable, 2)
    seeds = rng.sample(range(1, 99999), 13)
    sim_seed = seeds[12]
    constants = (f"\n# docs/retry-policy.md\nRETRYABLE = {{{', '.join(repr(c) for c in sorted(retryable))}}}\n"
                 f"MAX_ATTEMPTS = {max_attempts}\nBASE_DELAY_MS = {base}\nMULTIPLIER = {mult}\nMAX_DELAY_MS = {cap}\n"
                 f"DEADLINE_MS = {deadline}\n")
    before, after = RETRY_AFTER_CODE[rule]
    loop = fill(RETRY_LOOP, {"DELAY_BODY": before + RETRY_JITTER[jitter] + after}, lang)
    args_src = ", ".join(f"{k}={v!r}" for k, v in args.items())
    p = {"pkg": skin["pkg"], "api": api, "Client": skin["Client"], "op": skin["op"], "service": skin["service"],
         "use": use, "use_cap": _cap(use), "timeout": timeout, "sim_seed": sim_seed, "lat": lat, "args": args_src}
    initial = fill(RETRY_CLIENT, {**p, "CONSTANTS": "", "CALL_BODY": RETRY_ONCE}, lang)
    fixed = fill(RETRY_CLIENT, {**p, "CONSTANTS": constants, "CALL_BODY": loop}, lang)
    stub_src = fill(RETRY_STUB, p, lang)
    core, client, stub = _oracle_runner(fixed, stub_src)

    def run(script, rng_seed):
        sim = core.Simulator(sim_seed, lat, lat)
        service = stub.StubService(sim, skin["service"], script)
        caller = getattr(client, skin["Client"])(sim, "app", skin["service"], random.Random(rng_seed))
        process = sim.spawn(getattr(caller, skin["op"])(**args))
        sim.run(until=10_000_000.0)
        code = getattr(process.error, "code", None) if process.error is not None else None
        return code, [round(t, 6) for t, _ in service.attempts]

    scripts = {
        "success": ["unavailable"] * 2 + ["ok"],
        "max": ["unavailable"] * (max_attempts - 1) + [("throttled", 10), "ok"],
        "timeout": ["drop", "ok"],
        "ra": [("throttled", ra), "unavailable", "ok"],
        "deadline": ["drop"] * (max_attempts + 2),
        "success2": ["unavailable"] * (max_attempts - 1) + ["ok"],
        "ra2": [("throttled", ra2), "unavailable", "ok"],
        "mixed": ["unavailable", "drop", "ok"],
    }
    rng_seed = {"success": seeds[2], "max": seeds[3], "timeout": seeds[4], "ra": seeds[5], "deadline": seeds[6],
                "success2": seeds[9], "ra2": seeds[10], "mixed": seeds[11]}
    expect = {"success": (None, 3), "max": ("throttled", max_attempts), "timeout": (None, 2), "ra": (None, 3),
              "deadline": ("timeout", 2), "success2": (None, max_attempts), "ra2": (None, 3), "mixed": (None, 3)}
    times = {}
    for name, script in scripts.items():
        code, observed = run(script, rng_seed[name])
        if (code, len(observed)) != expect[name]:
            raise RuntimeError(f"retry oracle seed {seed}: {name} gave {code}, {len(observed)} attempts")
        times[name] = observed
    p.update({"value": repr({"op": skin["op"], **args}), "nr1": nr1, "nr2": nr2,
              **{f"r{i}": seeds[i - 1] for i in range(1, 10)}, "h1": seeds[9], "h2": seeds[10], "h3": seeds[11],
              **{f"script_{k}": repr(v) for k, v in scripts.items()}, **{f"times_{k}": repr(v) for k, v in times.items()}})
    sep = TEXT.LIST_SEP[lang]
    policy = fill(TEXT.RETRY_POLICY[lang], {
        **p, "retryable_text": sep.join(f"`{c}`" for c in retryable),
        "non_retryable_text": sep.join(f"`{c}`" for c in non_retryable) + TEXT.NON_RETRYABLE_TAIL[lang],
        "max_attempts": max_attempts, "cap": cap, "base": base, "mult": mult, "deadline": deadline,
        "jitter_text": TEXT.JITTER_TEXT[jitter][lang], "retry_after_text": TEXT.RETRY_AFTER_TEXT[rule if jitter != "none" else f"{rule}-no-jitter"][lang]}, lang)
    pkg = skin["pkg"]
    files = {
        f"{pkg}/__init__.py": fill(RETRY_INIT, p, lang),
        f"{pkg}/client.py": initial,
        "tests/__init__.py": "",
        "tests/stub_service.py": stub_src,
        "tests/test_retry_policy.py": fill(RETRY_TESTS, p, lang),
        "docs/retry-policy.md": policy,
        "README.md": fill(TEXT.README[lang], {"heading": TEXT.RETRY_HEADING[lang].format(api=api),
                                              "what": TEXT.RETRY_WHAT[lang].format(api=api, use=use),
                                              "spec": "docs/retry-policy.md",
                                              "layout": fill(TEXT.RETRY_LAYOUT[lang], p, lang)}, lang),
    }
    visible_fail = ["test_retries_until_success", "test_gives_up_after_max_attempts", "test_timeout_is_retried",
                    "test_retry_after_is_honoured", "test_deadline_stops_retrying", "test_attempts_share_one_request_id",
                    f"test_{nr2}_after_a_retry_is_raised"]
    visible_pass = ["test_first_attempt_succeeds", f"test_{nr1}_is_not_retried"]
    hidden = ["test_schedule_with_another_seed", "test_throttle_then_unavailable", "test_error_then_timeout"]
    module, cls = "test_retry_policy", "RetryPolicyTest"
    request = rng.choice(TEXT.RETRY_REQUESTS[lang]).format(Client=skin["Client"], pkg=pkg, api=api, use=use,
                                                           use_cap=_cap(use))
    return {"files": files, "request": request, "variant": f"{jitter}-jitter-{rule}-retry-after", "language": lang,
            "oracle": [{"ops": [{"op": "write", "path": f"{pkg}/client.py", "text": fixed}],
                        "note": "implement docs/retry-policy.md in the client"}],
            "meta": {"failing": [_test_id(module, cls, t) for t in visible_fail] +
                                [_test_id("test_zz_acceptance", "AcceptanceTest", t) for t in hidden],
                     "passing": [_test_id(module, cls, t) for t in visible_pass],
                     "hidden": fill(RETRY_HIDDEN, p, lang),
                     "policy": {"max_attempts": max_attempts, "base": base, "mult": mult, "cap": cap,
                                "timeout": timeout, "deadline": deadline, "jitter": jitter, "retry_after": rule}}}


# ================================================================ 公共：README、生成、判分


SIM_INIT = '''"""{{c:sim_init}}"""

from .core import Call, Join, Network, Node, Process, SimulationError, Simulator, Sleep

__all__ = ["Call", "Join", "Network", "Node", "Process", "SimulationError", "Simulator", "Sleep"]
'''


def generate(family, seed):
    if family == "distributed-replication-bug":
        task = _kv(seed)
    elif family == "distributed-queue-duplicates":
        task = _queue(seed)
    elif family == "distributed-retry-backoff":
        task = _retry(seed)
    else:
        raise ValueError(f"unknown family {family!r}")
    lang = task["language"]
    task["files"] = {"sim/__init__.py": fill(SIM_INIT, {}, lang), "sim/core.py": fill(SIM_CORE, {}, lang),
                     **task["files"]}
    nfc = lambda text: unicodedata.normalize("NFC", text)
    task["files"] = {rel: nfc(text) for rel, text in task["files"].items()}
    task["request"] = nfc(task["request"])
    task["meta"]["hidden"] = nfc(task["meta"]["hidden"])
    for step in task["oracle"]:
        for op in step["ops"]:
            if "text" in op:
                op["text"] = nfc(op["text"])
    for rel, text in [*task["files"].items(), *((op["path"], op["text"]) for step in task["oracle"]
                                                for op in step["ops"] if "text" in op)]:
        if rel.endswith(".py"):
            compile(text, rel, "exec")  # 每种语言的注释与文档字符串都不能弄坏源码
    return task


def grade(task, workspace, initial):
    """sim/ 与 tests/ 换回原样，加上隐藏用例，跑整套 unittest。"""
    meta = task["meta"]
    with common.Scratch(prefix="otu-dist-") as scratch:
        root = scratch.copy(workspace)
        for top in PROTECTED:
            shutil.rmtree(root / top, ignore_errors=True)
        for rel, text in task["files"].items():
            if rel.split("/", 1)[0] in PROTECTED:
                (root / rel).parent.mkdir(parents=True, exist_ok=True)
                (root / rel).write_text(text, encoding="utf-8")
        (root / HIDDEN).write_text(meta["hidden"], encoding="utf-8")
        results = common.unittest_results(root, start="tests", top=".", timeout=120)
    earnable = [{"id": test, "cost": 1, "ok": results.get(test) == "pass"} for test in meta["failing"]]
    broken = [test for test in meta["passing"] if results.get(test) != "pass"]
    return {"earnable": earnable,
            "breakable": [{"id": "previously-passing-tests", "ok": not broken, "detail": broken[:5]}]}
