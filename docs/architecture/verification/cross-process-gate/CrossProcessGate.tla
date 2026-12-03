--------------------------- MODULE CrossProcessGate ---------------------------
(***************************************************************************)
(* The settle gate across processes. Each domain has one writer in one    *)
(* process: the tenant domain t in the storage service, the unit domains   *)
(* u and v in two workers. A commit takes effect at once and a sync covers *)
(* what took effect so far; the kernel may write back on its own, so the   *)
(* disk holds a prefix of each domain between what a sync covered and what *)
(* took effect.                                                            *)
(*                                                                         *)
(* A process rests on what it knows: its own commits, what it read from    *)
(* another process's domain, and what a message told it. A commit rests on *)
(* everything its process knows. An external effect and a message to      *)
(* another process both leave through the gate and carry what the process *)
(* knew when they entered it. A unit domain is locked by its holder, so    *)
(* only the tenant domain is read across processes; a worker writes to it  *)
(* by a message to the storage service.                                    *)
(*                                                                         *)
(*   ForeignReadsSynced  a reader of another process's domain sees only    *)
(*                       synced commits (that domain syncs at every commit)*)
(*   ForeignPreSync      a commit that rests on a foreign commit waits     *)
(*                       until that commit is synced                       *)
(*   OwnOnlyGate         negative: the gate waits only for the sender's    *)
(*                       own domains                                       *)
(*   NoGate              negative: nothing waits                           *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS MaxCommits, MaxOut,
          ForeignReadsSynced, ForeignPreSync, OwnOnlyGate, NoGate

Domains == {"t", "u", "v"}
Procs == {"store", "w1", "w2"}
Workers == {"w1", "w2"}
Owner(d) == CASE d = "t" -> "store" [] d = "u" -> "w1" [] d = "v" -> "w2"
Owns(p) == {d \in Domains : Owner(d) = p}
Zero == [d \in Domains |-> 0]
Vecs == [Domains -> 0..MaxCommits]
Max2(a, b) == IF a >= b THEN a ELSE b
Join(x, y) == [d \in Domains |-> Max2(x[d], y[d])]
Below(x, y) == \A d \in Domains : x[d] <= y[d]
None == [kind |-> "none", to |-> "store", dep |-> Zero]

VARIABLES
  written,   \* per domain: commits that took effect
  deps,      \* per domain, per commit: the vector it rests on
  synced,    \* per domain: commits a sync answered as on disk
  disk,      \* per domain: commits on disk
  target,    \* per domain: the count a sync in flight covers, 0 = none
  know,      \* per process: the vector it rests on now
  gated,     \* per process: what waits at the gate
  msgs,      \* messages between processes: [to, dep]
  effects,   \* external effects that left: their vectors
  out,       \* history: how many things left through gates
  lost

vars == <<written, deps, synced, disk, target, know, gated, msgs, effects, out, lost>>

Init ==
  /\ written = Zero
  /\ deps = [d \in Domains |-> [i \in 1..MaxCommits |-> Zero]]
  /\ synced = Zero /\ disk = Zero /\ target = Zero
  /\ know = [p \in Procs |-> Zero]
  /\ gated = [p \in Procs |-> None]
  /\ msgs = {} /\ effects = {} /\ out = 0
  /\ lost = FALSE

ForeignCovered(p) == \A d \in Domains \ Owns(p) : know[p][d] <= synced[d]

Commit(d) ==
  LET p == Owner(d) IN
  /\ ~lost /\ written[d] < MaxCommits
  /\ ~ForeignPreSync \/ ForeignCovered(p)
  /\ deps' = [deps EXCEPT ![d][written[d] + 1] = [know[p] EXCEPT ![d] = written[d]]]
  /\ written' = [written EXCEPT ![d] = @ + 1]
  /\ know' = [know EXCEPT ![p][d] = written[d] + 1]
  /\ UNCHANGED <<synced, disk, target, gated, msgs, effects, out, lost>>

Read(p, d) ==
  /\ ~lost /\ Owner(d) # p
  /\ know' = [know EXCEPT ![p][d] =
                Max2(@, IF ForeignReadsSynced THEN synced[d] ELSE written[d])]
  /\ UNCHANGED <<written, deps, synced, disk, target, gated, msgs, effects, out, lost>>

SyncStart(d) ==
  /\ ~lost /\ target[d] = 0 /\ synced[d] < written[d]
  /\ target' = [target EXCEPT ![d] = written[d]]
  /\ UNCHANGED <<written, deps, synced, disk, know, gated, msgs, effects, out, lost>>

SyncDone(d) ==
  /\ ~lost /\ target[d] > 0
  /\ disk' = [disk EXCEPT ![d] = Max2(@, target[d])]
  /\ synced' = [synced EXCEPT ![d] = target[d]]
  /\ target' = [target EXCEPT ![d] = 0]
  /\ UNCHANGED <<written, deps, know, gated, msgs, effects, out, lost>>

(* A domain read by other processes syncs every commit before readers see  *)
(* it: with ForeignReadsSynced the tenant domain's sync is immediate.      *)
SyncEager(d) ==
  /\ ForeignReadsSynced /\ ~lost /\ synced[d] < written[d]
  /\ synced' = [synced EXCEPT ![d] = written[d]]
  /\ disk' = [disk EXCEPT ![d] = written[d]]
  /\ UNCHANGED <<written, deps, target, know, gated, msgs, effects, out, lost>>

KernelWritesBack(d) ==
  /\ ~lost /\ disk[d] < written[d]
  /\ disk' = [disk EXCEPT ![d] = @ + 1]
  /\ UNCHANGED <<written, deps, synced, target, know, gated, msgs, effects, out, lost>>

EnterGate(p, kind, q) ==
  /\ ~lost /\ gated[p].kind = "none" /\ out < MaxOut
  /\ IF kind = "msg" THEN q # p ELSE q = p
  /\ gated' = [gated EXCEPT ![p] = [kind |-> kind, to |-> q, dep |-> know[p]]]
  /\ UNCHANGED <<written, deps, synced, disk, target, know, msgs, effects, out, lost>>

Covers(p, dep) ==
  \/ NoGate
  \/ \A d \in (IF OwnOnlyGate THEN Owns(p) ELSE Domains) : dep[d] <= synced[d]

Leave(p) ==
  LET g == gated[p] IN
  /\ ~lost /\ g.kind # "none"
  /\ Covers(p, g.dep)
  /\ IF g.kind = "ext"
       THEN /\ effects' = effects \cup {g.dep} /\ UNCHANGED msgs
       ELSE /\ msgs' = msgs \cup {[to |-> g.to, dep |-> g.dep]} /\ UNCHANGED effects
  /\ gated' = [gated EXCEPT ![p] = None]
  /\ out' = out + 1
  /\ UNCHANGED <<written, deps, synced, disk, target, know, lost>>

Receive(m) ==
  /\ ~lost /\ m \in msgs
  /\ know' = [know EXCEPT ![m.to] = Join(@, m.dep)]
  /\ msgs' = msgs \ {m}
  /\ UNCHANGED <<written, deps, synced, disk, target, gated, effects, out, lost>>

PowerLoss ==
  /\ ~lost /\ lost' = TRUE
  /\ UNCHANGED <<written, deps, synced, disk, target, know, gated, msgs, effects, out>>

Next ==
  \/ \E d \in Domains : Commit(d) \/ SyncStart(d) \/ SyncDone(d) \/ SyncEager(d)
                        \/ KernelWritesBack(d)
  \/ \E p \in Workers : Read(p, "t")
  \/ \E p \in Workers, q \in Procs, k \in {"ext", "msg"} : EnterGate(p, k, q)
  \/ \E p \in Procs : Leave(p)
  \/ \E m \in msgs : Receive(m)
  \/ PowerLoss

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ written \in Vecs /\ synced \in Vecs /\ disk \in Vecs /\ target \in Vecs
  /\ know \in [Procs -> Vecs]
  /\ \A d \in Domains : disk[d] <= written[d] /\ synced[d] <= disk[d]

(* Whatever an external effect rests on is on disk.                        *)
EffectAfterSync == \A e \in effects : Below(e, disk)

(* What the disk holds is closed under "rests on", across domains.          *)
DurablePrefix ==
  \A d \in Domains : \A i \in 1..MaxCommits :
    i <= disk[d] => Below(deps[d][i], disk)

-----------------------------------------------------------------------------
(* Witnesses: each must be violated in the positive configurations.         *)
W_NoForeignRest ==
  \A d \in Domains : \A i \in 1..MaxCommits : \A e \in Domains \ {d} : deps[d][i][e] = 0
W_NoForwardedRest ==
  \A d \in Domains : \A i \in 1..MaxCommits :
    ~(deps[d][i]["t"] > 0 /\ Owner(d) # "store" /\ \E e \in {"u", "v"} \ {d} : deps[d][i][e] > 0)
W_NoEffect == effects = {}
=============================================================================
