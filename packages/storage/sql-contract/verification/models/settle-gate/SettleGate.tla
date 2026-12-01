------------------------------ MODULE SettleGate ------------------------------
(* Commits of a tenant domain take effect without a sync; a sync covers what   *)
(* took effect so far. An effect fixes what it carries when it enters the gate *)
(* and leaves the process only after a sync covered everything that had taken  *)
(* effect at that moment. A system domain syncs at every commit; its commit is *)
(* asked at one moment and runs after every tenant domain synced what had      *)
(* taken effect at that moment. The disk holds a prefix of each domain: at     *)
(* least what a sync covered, at most what took effect, since the kernel may   *)
(* write back on its own.                                                      *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Tenants,           \* tenant domains
          System,            \* the one shared domain
          All,               \* the scope of an effect that may rest on every domain
          MaxCommits,        \* bound on the commits of a run
          MaxEffects,        \* bound on the effects of a run
          NoGate,            \* negative control: an effect leaves without a sync
          NoPreSync,         \* negative control: a system commit does not wait for the tenants
          RetryAfterFailure, \* negative control: a failed sync is tried again and answered as done
          LateContent        \* negative control: an effect carries what it saw after it entered the gate

Domains == Tenants \cup {System}
Scopes == Tenants \cup {All}

VARIABLES log,      \* the commits in the order they took effect: [dom, basis], basis = the log length when it was asked
          synced,   \* per domain: how many of its commits a sync answered as on disk
          disk,     \* per domain: how many of its commits are on disk
          target,   \* per domain: the count a sync in flight will cover, or 0 when none is in flight
          broken,   \* per domain: a sync failed
          asked,    \* the log lengths at which a system commit was asked and has not run yet
          gated,    \* the effects inside the gate: [at, of], at = the log length when it entered
          effects,  \* the effects that left the process: [at, of]
          lost      \* the power went: nothing moves any more

vars == <<log, synced, disk, target, broken, asked, gated, effects, lost>>

Written(d) == Cardinality({i \in 1..Len(log) : log[i].dom = d})
WrittenUpTo(d, p) == Cardinality({i \in 1..p : log[i].dom = d})

\* What an effect of this scope may rest on: tenants do not see each other.
RestsOn(s) == IF s = All THEN Domains ELSE {s, System}

Covered(d, p) == ~broken[d] /\ WrittenUpTo(d, p) <= synced[d]

Init ==
  /\ log = <<>>
  /\ synced = [d \in Domains |-> 0]
  /\ disk = [d \in Domains |-> 0]
  /\ target = [d \in Domains |-> 0]
  /\ broken = [d \in Domains |-> FALSE]
  /\ asked = {}
  /\ gated = {}
  /\ effects = {}
  /\ lost = FALSE

CommitTenant(d) ==
  /\ ~lost /\ d \in Tenants /\ ~broken[d]
  /\ Len(log) < MaxCommits
  /\ log' = Append(log, [dom |-> d, basis |-> Len(log)])
  /\ UNCHANGED <<synced, disk, target, broken, asked, gated, effects, lost>>

AskSystem ==
  /\ ~lost /\ asked = {}
  /\ Len(log) < MaxCommits
  /\ asked' = {Len(log)}
  /\ UNCHANGED <<log, synced, disk, target, broken, gated, effects, lost>>

CommitSystem ==
  /\ ~lost
  /\ Len(log) < MaxCommits
  /\ \E p \in asked :
       /\ NoPreSync \/ \A t \in Tenants : Covered(t, p)
       /\ log' = Append(log, [dom |-> System, basis |-> p])
       /\ asked' = asked \ {p}
  /\ synced' = [synced EXCEPT ![System] = Written(System) + 1]
  /\ disk' = [disk EXCEPT ![System] = Written(System) + 1]
  /\ UNCHANGED <<target, broken, gated, effects, lost>>

SyncStart(d) ==
  /\ ~lost /\ d \in Tenants /\ ~broken[d]
  /\ target[d] = 0
  /\ synced[d] < Written(d)
  /\ target' = [target EXCEPT ![d] = Written(d)]
  /\ UNCHANGED <<log, synced, disk, broken, asked, gated, effects, lost>>

SyncDone(d) ==
  /\ ~lost /\ d \in Tenants
  /\ target[d] > 0
  /\ ~broken[d]
  /\ disk' = [disk EXCEPT ![d] = IF disk[d] > target[d] THEN disk[d] ELSE target[d]]
  /\ synced' = [synced EXCEPT ![d] = target[d]]
  /\ target' = [target EXCEPT ![d] = 0]
  /\ UNCHANGED <<log, broken, asked, gated, effects, lost>>

SyncFail(d) ==
  /\ ~lost /\ d \in Tenants
  /\ target[d] > 0
  /\ ~broken[d]
  /\ broken' = [broken EXCEPT ![d] = TRUE]
  /\ UNCHANGED <<log, synced, disk, target, asked, gated, effects, lost>>

\* Only the negative control takes this step: the failed sync is answered as done without the disk holding it.
FalseSuccess(d) ==
  /\ RetryAfterFailure
  /\ ~lost /\ d \in Tenants
  /\ broken[d] /\ target[d] > 0
  /\ synced' = [synced EXCEPT ![d] = target[d]]
  /\ target' = [target EXCEPT ![d] = 0]
  /\ broken' = [broken EXCEPT ![d] = FALSE]
  /\ UNCHANGED <<log, disk, asked, gated, effects, lost>>

KernelWritesBack(d) ==
  /\ ~lost
  /\ disk[d] < Written(d)
  /\ disk' = [disk EXCEPT ![d] = disk[d] + 1]
  /\ UNCHANGED <<log, synced, target, broken, asked, gated, effects, lost>>

EnterGate(s) ==
  /\ ~lost /\ gated = {}
  /\ Cardinality(effects) < MaxEffects
  /\ gated' = {[at |-> Len(log), of |-> s]}
  /\ UNCHANGED <<log, synced, disk, target, broken, asked, effects, lost>>

Leave ==
  /\ ~lost
  /\ \E e \in gated :
       /\ NoGate \/ \A d \in RestsOn(e.of) : Covered(d, e.at)
       /\ effects' = effects \cup {IF LateContent THEN [at |-> Len(log), of |-> e.of] ELSE e}
       /\ gated' = gated \ {e}
  /\ UNCHANGED <<log, synced, disk, target, broken, asked, lost>>

PowerLoss ==
  /\ ~lost
  /\ lost' = TRUE
  /\ UNCHANGED <<log, synced, disk, target, broken, asked, gated, effects>>

Next ==
  \/ \E d \in Tenants : CommitTenant(d) \/ SyncStart(d) \/ SyncDone(d) \/ SyncFail(d) \/ FalseSuccess(d)
  \/ \E d \in Domains : KernelWritesBack(d)
  \/ \E s \in Scopes : EnterGate(s)
  \/ AskSystem
  \/ CommitSystem
  \/ Leave
  \/ PowerLoss

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ \A i \in 1..Len(log) : log[i].dom \in Domains /\ log[i].basis \in 0..(i - 1)
  /\ \A d \in Domains : synced[d] \in 0..MaxCommits /\ disk[d] \in 0..MaxCommits /\ target[d] \in 0..MaxCommits
  /\ \A d \in Domains : disk[d] <= Written(d)

\* Whatever an effect could rest on is on disk.
EffectAfterSync ==
  \A e \in effects : \A d \in RestsOn(e.of) : WrittenUpTo(d, e.at) <= disk[d]

\* The commit at place i of the log is on disk.
OnDisk(i) == WrittenUpTo(log[i].dom, i) <= disk[log[i].dom]

\* A commit may rest on the earlier commits of its own domain and of the system domain;
\* a system commit may also rest on every commit that had taken effect when it was asked.
MayRestOn(i, j) ==
  /\ j < i
  /\ \/ log[j].dom = log[i].dom
     \/ log[j].dom = System
     \/ log[i].dom = System /\ j <= log[i].basis

\* What the disk holds is closed under "may rest on": after the power goes, no commit is left without its ground.
DurablePrefix ==
  \A i \in 1..Len(log) : OnDisk(i) => \A j \in 1..Len(log) : MayRestOn(i, j) => OnDisk(j)

\* Nobody was told "on disk" about a commit the disk does not hold.
NoFalseSync ==
  \A d \in Domains : synced[d] <= disk[d]
=============================================================================
