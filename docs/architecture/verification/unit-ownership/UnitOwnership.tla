---------------------------- MODULE UnitOwnership ----------------------------
(***************************************************************************)
(* Ownership of a work unit (a session unit, an execution slot or a tenant *)
(* unit) across worker processes on one machine, with the distributed     *)
(* future as a flag.                                                       *)
(*                                                                         *)
(* A unit has a durable store (its own domain database) that holds a       *)
(* writer generation (epoch) and the status of each step. A worker drives  *)
(* the unit while it holds the unit lock: it commits an intent, commits    *)
(* the dispatch marker, performs the external effect, and commits done.    *)
(* The daemon's assignment table only proposes a worker; the lock decides. *)
(* A worker that claims the unit bumps the epoch and adopts the steps that *)
(* the previous holder left open: an intent without a marker is resumed,   *)
(* a marker without done becomes unknown and is never sent again.          *)
(*                                                                         *)
(* Mechanism flags (TRUE/FALSE) select the variant that a configuration    *)
(* checks; the negative configurations switch one mechanism off and must   *)
(* report the invariant that the mechanism protects.                       *)
(*   Exclusive            the lock admits one holder (SQLite EXCLUSIVE)    *)
(*   Fence                a commit needs the holder's epoch = the durable  *)
(*                        epoch; otherwise the writer exits                *)
(*   LockMayBeLost        the lock can be lost while the holder lives      *)
(*                        (a lock service that reclaims by time; a write   *)
(*                        connection that closes)                          *)
(*   EvidenceByAssignment an assigned worker adopts the unit's open steps  *)
(*                        without holding the lock (a tenant-wide scan)    *)
(*   ReissueUnknown       adoption sends a step again when its outcome is  *)
(*                        unknown                                          *)
(*   NoGate               the effect may precede its durable marker        *)
(*   Replace              the daemon reassigns a unit whose worker died    *)
(*   FairRestart          a dead worker is eventually started again in its *)
(*                        own slot (the unit waits for its home slot)      *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Procs, Units, MaxSteps, MaxEpoch,
          MaxCrashes, MaxMoves, MaxMisassign, MaxLosses,
          Exclusive, Fence, LockMayBeLost, EvidenceByAssignment,
          ReissueUnknown, NoGate, Replace, FairRestart

ASSUME MaxCrashes < Cardinality(Procs)

Steps  == 1..MaxSteps
Phases == {"idle", "intended", "dispatched", "sent", "effected"}
Status == {"none", "intent", "dispatched", "done", "unknown"}
NoStage == [s |-> 0, ph |-> "none"]
Stages == {NoStage} \cup [s : 1..(MaxSteps + 1), ph : Phases]

VARIABLES
  alive,       \* process is running
  lockHolder,  \* the lock service's view: who holds the unit lock
  epoch,       \* durable writer generation of the unit
  held,        \* in memory: the epoch a worker believes it holds, 0 = none
  stage,       \* in memory: the step a worker drives and its phase
  assignment,   \* daemon's soft state
  draining,    \* daemon asked the holder to move the unit to this target
  status,      \* durable status of each step
  effects,     \* history: external effects performed per step
  forked,      \* history: a commit landed on a state its writer did not see
  crashes, moves, misassigns, losses

vars == <<alive, lockHolder, epoch, held, stage, assignment, draining,
          status, effects, forked, crashes, moves, misassigns, losses>>

Max(S) == CHOOSE m \in S : \A x \in S : x <= m

Perms == Permutations(Procs)

Init ==
  /\ alive = [p \in Procs |-> TRUE]
  /\ lockHolder = [u \in Units |-> {}]
  /\ epoch = [u \in Units |-> 0]
  /\ held = [p \in Procs |-> [u \in Units |-> 0]]
  /\ stage = [p \in Procs |-> [u \in Units |-> NoStage]]
  /\ assignment \in [Units -> Procs]
  /\ draining = [u \in Units |-> {}]
  /\ status = [u \in Units |-> [k \in Steps |-> "none"]]
  /\ effects = [u \in Units |-> [k \in Steps |-> 0]]
  /\ forked = [u \in Units |-> FALSE]
  /\ crashes = 0 /\ moves = 0 /\ misassigns = 0 /\ losses = 0

(* Adoption reads the durable status at claim time.                        *)
Adopted(st) ==
  [k \in Steps |-> IF st[k] = "dispatched" /\ ~ReissueUnknown
                     THEN "unknown" ELSE st[k]]

ResumeAt(st) ==
  IF \E k \in Steps : st[k] = "intent"
    THEN [s |-> CHOOSE k \in Steps : st[k] = "intent", ph |-> "intended"]
  ELSE IF ReissueUnknown /\ \E k \in Steps : st[k] = "dispatched"
    THEN [s |-> CHOOSE k \in Steps : st[k] = "dispatched", ph |-> "dispatched"]
  ELSE [s |-> Max({k \in Steps : st[k] # "none"} \cup {0}) + 1, ph |-> "idle"]

Driving(p, u) == alive[p] /\ held[p][u] > 0

(* One commit of the holder p to unit u's store. With Fence, a commit from  *)
(* a stale generation answers unknown and the writer exits: the worker      *)
(* drops the unit and closes its connection.                                *)
TryCommit(p, u, k, expect, new, next) ==
  IF Fence /\ held[p][u] # epoch[u]
    THEN /\ held' = [held EXCEPT ![p][u] = 0]
         /\ stage' = [stage EXCEPT ![p][u] = NoStage]
         /\ lockHolder' = [lockHolder EXCEPT ![u] = @ \ {p}]
         /\ UNCHANGED <<status, forked>>
    ELSE /\ status' = [status EXCEPT ![u][k] = new]
         /\ forked' = IF status[u][k] # expect
                        THEN [forked EXCEPT ![u] = TRUE] ELSE forked
         /\ stage' = [stage EXCEPT ![p][u] = next]
         /\ UNCHANGED <<held, lockHolder>>

Counters == <<crashes, moves, misassigns, losses>>

ClaimBusy(p, u) ==
  /\ Exclusive
  /\ alive[p] /\ assignment[u] = p /\ held[p][u] = 0
  /\ lockHolder[u] # {}
  /\ assignment' = [assignment EXCEPT ![u] = CHOOSE q \in lockHolder[u] : TRUE]
  /\ UNCHANGED <<alive, lockHolder, epoch, held, stage, draining,
                 status, effects, forked, crashes, moves, misassigns, losses>>

ClaimWin(p, u) ==
  /\ alive[p] /\ assignment[u] = p /\ held[p][u] = 0
  /\ ~Exclusive \/ lockHolder[u] = {}
  /\ epoch[u] < MaxEpoch
  /\ lockHolder' = [lockHolder EXCEPT ![u] = @ \cup {p}]
  /\ epoch' = [epoch EXCEPT ![u] = @ + 1]
  /\ held' = [held EXCEPT ![p][u] = epoch[u] + 1]
  /\ status' = [status EXCEPT ![u] = Adopted(status[u])]
  /\ stage' = [stage EXCEPT ![p][u] = ResumeAt(status[u])]
  /\ UNCHANGED <<alive, assignment, draining, effects, forked,
                 crashes, moves, misassigns, losses>>

Claim(p, u) == ClaimBusy(p, u) \/ ClaimWin(p, u)

Intend(p, u) ==
  LET k == stage[p][u].s IN
  /\ Driving(p, u) /\ stage[p][u].ph = "idle" /\ k <= MaxSteps
  /\ draining[u] = {}
  /\ TryCommit(p, u, k, "none", "intent", [s |-> k, ph |-> "intended"])
  /\ UNCHANGED <<alive, epoch, assignment, draining, effects,
                 crashes, moves, misassigns, losses>>

Mark(p, u) ==
  LET k == stage[p][u].s IN
  /\ ~NoGate
  /\ Driving(p, u) /\ stage[p][u].ph = "intended"
  /\ TryCommit(p, u, k, "intent", "dispatched", [s |-> k, ph |-> "dispatched"])
  /\ UNCHANGED <<alive, epoch, assignment, draining, effects,
                 crashes, moves, misassigns, losses>>

Effect(p, u) ==
  LET k == stage[p][u].s IN
  /\ Driving(p, u) /\ stage[p][u].ph = "dispatched"
  /\ effects' = [effects EXCEPT ![u][k] = @ + 1]
  /\ stage' = [stage EXCEPT ![p][u] = [s |-> k, ph |-> "effected"]]
  /\ UNCHANGED <<alive, lockHolder, epoch, held, assignment, draining,
                 status, forked, crashes, moves, misassigns, losses>>

EarlySend(p, u) ==
  LET k == stage[p][u].s IN
  /\ NoGate
  /\ Driving(p, u) /\ stage[p][u].ph = "intended"
  /\ effects' = [effects EXCEPT ![u][k] = @ + 1]
  /\ stage' = [stage EXCEPT ![p][u] = [s |-> k, ph |-> "sent"]]
  /\ UNCHANGED <<alive, lockHolder, epoch, held, assignment, draining,
                 status, forked, crashes, moves, misassigns, losses>>

LateMark(p, u) ==
  LET k == stage[p][u].s IN
  /\ NoGate
  /\ Driving(p, u) /\ stage[p][u].ph = "sent"
  /\ TryCommit(p, u, k, "intent", "dispatched", [s |-> k, ph |-> "effected"])
  /\ UNCHANGED <<alive, epoch, assignment, draining, effects,
                 crashes, moves, misassigns, losses>>

Finish(p, u) ==
  LET k == stage[p][u].s IN
  /\ Driving(p, u) /\ stage[p][u].ph = "effected"
  /\ TryCommit(p, u, k, "dispatched", "done", [s |-> k + 1, ph |-> "idle"])
  /\ UNCHANGED <<alive, epoch, assignment, draining, effects,
                 crashes, moves, misassigns, losses>>

(* A worker that is placed on u but does not hold its lock adopts u's open *)
(* steps as if the previous owner were gone: it resends an intent without  *)
(* a marker and closes a marker without done as unknown.                   *)
ForeignAdopt(q, u) ==
  /\ EvidenceByAssignment
  /\ alive[q] /\ assignment[u] = q /\ held[q][u] = 0
  /\ \E k \in Steps :
       \/ /\ status[u][k] = "intent"
          /\ status' = [status EXCEPT ![u][k] = "dispatched"]
          /\ effects' = [effects EXCEPT ![u][k] = @ + 1]
       \/ /\ status[u][k] = "dispatched"
          /\ status' = [status EXCEPT ![u][k] = "unknown"]
          /\ UNCHANGED effects
  /\ UNCHANGED <<alive, lockHolder, epoch, held, stage, assignment, draining,
                 forked, crashes, moves, misassigns, losses>>

Crash(p) ==
  /\ alive[p] /\ crashes < MaxCrashes
  /\ alive' = [alive EXCEPT ![p] = FALSE]
  /\ lockHolder' = [u \in Units |-> lockHolder[u] \ {p}]
  /\ draining' = [u \in Units |-> IF p \in lockHolder[u] THEN {} ELSE draining[u]]
  /\ held' = [held EXCEPT ![p] = [u \in Units |-> 0]]
  /\ stage' = [stage EXCEPT ![p] = [u \in Units |-> NoStage]]
  /\ crashes' = crashes + 1
  /\ UNCHANGED <<epoch, assignment, status, effects, forked,
                 moves, misassigns, losses>>

Restart(p) ==
  /\ ~alive[p]
  /\ alive' = [alive EXCEPT ![p] = TRUE]
  /\ UNCHANGED <<lockHolder, epoch, held, stage, assignment, draining,
                 status, effects, forked, crashes, moves, misassigns, losses>>

LoseLock(p, u) ==
  /\ LockMayBeLost /\ losses < MaxLosses
  /\ p \in lockHolder[u]
  /\ lockHolder' = [lockHolder EXCEPT ![u] = @ \ {p}]
  /\ losses' = losses + 1
  /\ UNCHANGED <<alive, epoch, held, stage, assignment, draining,
                 status, effects, forked, crashes, moves, misassigns>>

Misassign(u, p) ==
  /\ misassigns < MaxMisassign /\ assignment[u] # p
  /\ assignment' = [assignment EXCEPT ![u] = p]
  /\ misassigns' = misassigns + 1
  /\ UNCHANGED <<alive, lockHolder, epoch, held, stage, draining,
                 status, effects, forked, crashes, moves, losses>>

ReplaceOrphan(u, p) ==
  /\ Replace
  /\ ~alive[assignment[u]] /\ alive[p]
  /\ assignment' = [assignment EXCEPT ![u] = p]
  /\ UNCHANGED <<alive, lockHolder, epoch, held, stage, draining,
                 status, effects, forked, crashes, moves, misassigns, losses>>

Drain(u, q) ==
  /\ moves < MaxMoves /\ draining[u] = {}
  /\ lockHolder[u] # {} /\ q \notin lockHolder[u] /\ alive[q]
  /\ draining' = [draining EXCEPT ![u] = {q}]
  /\ UNCHANGED <<alive, lockHolder, epoch, held, stage, assignment,
                 status, effects, forked, crashes, moves, misassigns, losses>>

Release(p, u) ==
  /\ draining[u] # {}
  /\ Driving(p, u) /\ stage[p][u].ph = "idle"
  /\ lockHolder' = [lockHolder EXCEPT ![u] = @ \ {p}]
  /\ held' = [held EXCEPT ![p][u] = 0]
  /\ stage' = [stage EXCEPT ![p][u] = NoStage]
  /\ assignment' = [assignment EXCEPT ![u] = CHOOSE q \in draining[u] : TRUE]
  /\ draining' = [draining EXCEPT ![u] = {}]
  /\ moves' = moves + 1
  /\ UNCHANGED <<alive, epoch, status, effects, forked,
                 crashes, misassigns, losses>>

Next ==
  \/ \E p \in Procs, u \in Units :
       \/ Claim(p, u) \/ Intend(p, u) \/ Mark(p, u) \/ Effect(p, u)
       \/ EarlySend(p, u) \/ LateMark(p, u) \/ Finish(p, u)
       \/ ForeignAdopt(p, u) \/ LoseLock(p, u) \/ Misassign(u, p)
       \/ ReplaceOrphan(u, p) \/ Drain(u, p) \/ Release(p, u)
  \/ \E p \in Procs : Crash(p) \/ Restart(p)

Fairness ==
  /\ \A u \in Units :
       /\ WF_vars(\E p \in Procs : ReplaceOrphan(u, p))
       /\ WF_vars(\E p \in Procs : Claim(p, u))
  /\ IF FairRestart THEN \A p \in Procs : WF_vars(Restart(p)) ELSE TRUE

Spec == Init /\ [][Next]_vars
LiveSpec == Spec /\ Fairness

-----------------------------------------------------------------------------
TypeOK ==
  /\ alive \in [Procs -> BOOLEAN]
  /\ lockHolder \in [Units -> SUBSET Procs]
  /\ epoch \in [Units -> 0..MaxEpoch]
  /\ held \in [Procs -> [Units -> 0..MaxEpoch]]
  /\ stage \in [Procs -> [Units -> Stages]]
  /\ assignment \in [Units -> Procs]
  /\ draining \in [Units -> SUBSET Procs]
  /\ status \in [Units -> [Steps -> Status]]
  /\ effects \in [Units -> [Steps -> Nat]]
  /\ forked \in [Units -> BOOLEAN]

(* The lock admits at most one holder.                                     *)
SingleHolder == \A u \in Units : Cardinality(lockHolder[u]) <= 1

(* Every commit extends the state its writer saw: no fact is overwritten. *)
LinearLog == \A u \in Units : ~forked[u]

(* Each step's external effect happens at most once.                       *)
EffectOnce == \A u \in Units, k \in Steps : effects[u][k] <= 1

(* An effect happens only after its marker is durable.                     *)
EffectAfterMarker ==
  \A u \in Units, k \in Steps :
    effects[u][k] > 0 => status[u][k] \in {"dispatched", "done", "unknown"}

(* At most one living worker holds the current generation.                 *)
OneEffectiveWriter ==
  \A u \in Units :
    Cardinality({p \in Procs : Driving(p, u) /\ held[p][u] = epoch[u]}) <= 1

LockImpliesHeld ==
  \A u \in Units : \A p \in lockHolder[u] : Driving(p, u)

(* Under kernel locks a worker that believes it holds u holds the lock and  *)
(* the current generation.                                                  *)
KernelLemma ==
  \A u \in Units, p \in Procs :
    Driving(p, u) => p \in lockHolder[u] /\ held[p][u] = epoch[u]

(* Every unit is held again and again by a living worker of the current    *)
(* generation.                                                              *)
EventuallyHeld ==
  \A u \in Units :
    []<>(\E p \in Procs : Driving(p, u) /\ held[p][u] = epoch[u])

-----------------------------------------------------------------------------
(* Witnesses: each must be violated in the positive configurations, which  *)
(* shows that the path it names is reachable and the checks above are not *)
(* vacuous.                                                                 *)
W_NoUnknown == \A u \in Units, k \in Steps : status[u][k] # "unknown"
W_NoDoneAfterUnknown ==
  \A u \in Units : ~(status[u][1] = "unknown" /\ status[u][MaxSteps] = "done")
W_NoMove == moves = 0
W_NoStaleWriter ==
  \A u \in Units, p \in Procs :
    ~(Driving(p, u) /\ held[p][u] # epoch[u]
      /\ (stage[p][u].ph \in {"intended", "effected"}
          \/ (stage[p][u].ph = "idle" /\ stage[p][u].s <= MaxSteps)))
=============================================================================
