------------------------------ MODULE SettleGate ------------------------------
(* Commits of a tenant domain take effect without a sync; a settle syncs what *)
(* took effect so far; an effect leaves the process only after a settle. A    *)
(* system domain syncs at every commit, after every tenant domain settled.   *)
(* The disk holds a prefix of each domain: at least what a settle synced, at  *)
(* most what took effect, since the kernel may write back on its own.        *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Tenants,          \* tenant domains
          System,           \* the one shared domain
          MaxCommits,       \* bound on the commits of a run
          MaxEffects,       \* bound on the effects of a run
          NoGate,           \* negative control: an effect leaves without a settle
          NoPreSettle,      \* negative control: a system commit does not settle the tenants first
          RetryAfterFailure \* negative control: a failed sync is tried again and answered as done

Domains == Tenants \cup {System}

VARIABLES log,      \* the commits in the order they took effect: a sequence of domains
          synced,   \* per domain: how many of its commits a settle answered as on disk
          disk,     \* per domain: how many of its commits are on disk
          target,   \* per domain: the count a sync in flight will cover, or 0 when none is in flight
          broken,   \* per domain: a sync failed
          effects,  \* the positions in the log at which an effect left the process
          lost      \* the power went: nothing moves any more

vars == <<log, synced, disk, target, broken, effects, lost>>

Written(d) == Cardinality({i \in 1..Len(log) : log[i] = d})
WrittenUpTo(d, p) == Cardinality({i \in 1..p : log[i] = d})

Init ==
  /\ log = <<>>
  /\ synced = [d \in Domains |-> 0]
  /\ disk = [d \in Domains |-> 0]
  /\ target = [d \in Domains |-> 0]
  /\ broken = [d \in Domains |-> FALSE]
  /\ effects = {}
  /\ lost = FALSE

Clean(d) == synced[d] = Written(d) /\ ~broken[d]

CommitTenant(d) ==
  /\ ~lost /\ d \in Tenants /\ ~broken[d]
  /\ Len(log) < MaxCommits
  /\ log' = Append(log, d)
  /\ UNCHANGED <<synced, disk, target, broken, effects, lost>>

CommitSystem ==
  /\ ~lost /\ ~broken[System]
  /\ Len(log) < MaxCommits
  /\ NoPreSettle \/ \A t \in Tenants : Clean(t)
  /\ log' = Append(log, System)
  /\ synced' = [synced EXCEPT ![System] = Written(System) + 1]
  /\ disk' = [disk EXCEPT ![System] = Written(System) + 1]
  /\ UNCHANGED <<target, broken, effects, lost>>

SettleStart(d) ==
  /\ ~lost /\ d \in Tenants /\ ~broken[d]
  /\ target[d] = 0
  /\ synced[d] < Written(d)
  /\ target' = [target EXCEPT ![d] = Written(d)]
  /\ UNCHANGED <<log, synced, disk, broken, effects, lost>>

SettleDone(d) ==
  /\ ~lost /\ d \in Tenants
  /\ target[d] > 0
  /\ ~broken[d]
  /\ disk' = [disk EXCEPT ![d] = IF disk[d] > target[d] THEN disk[d] ELSE target[d]]
  /\ synced' = [synced EXCEPT ![d] = target[d]]
  /\ target' = [target EXCEPT ![d] = 0]
  /\ UNCHANGED <<log, broken, effects, lost>>

SettleFail(d) ==
  /\ ~lost /\ d \in Tenants
  /\ target[d] > 0
  /\ ~broken[d]
  /\ broken' = [broken EXCEPT ![d] = TRUE]
  /\ UNCHANGED <<log, synced, disk, target, effects, lost>>

\* Only the negative control takes this step: the failed sync is answered as done without the disk holding it.
FalseSuccess(d) ==
  /\ RetryAfterFailure
  /\ ~lost /\ d \in Tenants
  /\ broken[d] /\ target[d] > 0
  /\ synced' = [synced EXCEPT ![d] = target[d]]
  /\ target' = [target EXCEPT ![d] = 0]
  /\ broken' = [broken EXCEPT ![d] = FALSE]
  /\ UNCHANGED <<log, disk, effects, lost>>

KernelWritesBack(d) ==
  /\ ~lost
  /\ disk[d] < Written(d)
  /\ disk' = [disk EXCEPT ![d] = disk[d] + 1]
  /\ UNCHANGED <<log, synced, target, broken, effects, lost>>

Effect ==
  /\ ~lost
  /\ Cardinality(effects) < MaxEffects
  /\ NoGate \/ \A d \in Domains : Clean(d)
  /\ effects' = effects \cup {Len(log)}
  /\ UNCHANGED <<log, synced, disk, target, broken, lost>>

PowerLoss ==
  /\ ~lost
  /\ lost' = TRUE
  /\ UNCHANGED <<log, synced, disk, target, broken, effects>>

Next ==
  \/ \E d \in Tenants : CommitTenant(d) \/ SettleStart(d) \/ SettleDone(d) \/ SettleFail(d) \/ FalseSuccess(d)
  \/ \E d \in Domains : KernelWritesBack(d)
  \/ CommitSystem
  \/ Effect
  \/ PowerLoss

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ log \in Seq(Domains)
  /\ \A d \in Domains : synced[d] \in 0..MaxCommits /\ disk[d] \in 0..MaxCommits /\ target[d] \in 0..MaxCommits
  /\ \A d \in Domains : disk[d] <= Written(d)

\* Whatever an effect could rest on is on disk.
EffectAfterSync ==
  \A p \in effects : \A d \in Domains : WrittenUpTo(d, p) <= disk[d]

\* The commit at place i of the log is on disk.
OnDisk(i) == WrittenUpTo(log[i], i) <= disk[log[i]]

\* A commit may rest on the earlier commits of its own domain and of the system domain;
\* a system commit may rest on every earlier commit.
MayRestOn(i, j) ==
  /\ j < i
  /\ \/ log[i] = System
     \/ log[j] = log[i]
     \/ log[j] = System

\* What the disk holds is closed under "may rest on": after the power goes, no commit is left without its ground.
DurablePrefix ==
  \A i \in 1..Len(log) : OnDisk(i) => \A j \in 1..Len(log) : MayRestOn(i, j) => OnDisk(j)

\* Nobody was told "on disk" about a commit the disk does not hold.
NoFalseSettle ==
  \A d \in Domains : synced[d] <= disk[d]
=============================================================================
