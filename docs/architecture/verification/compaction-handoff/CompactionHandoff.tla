-------------------------- MODULE CompactionHandoff --------------------------
(* Cross-domain and two-transaction-domain model of adaptive continuity handoff:
   ContextCompaction -> Agent -> Origin Session (S0) -> Successor Session (S1).

   S0 and S1 live in separate durable transaction domains. A worker process may
   crash between any two durable commits, or receive an unknown reply after a
   commit already landed.

   Rules under test (each disabled in one bad-*.cfg that must fail with exit 12):
     - GuardOpenWork: handoff-advised is allowed only when standing is main or
       handoff (never child), the run is an active request run (not asksNothing),
       and openWork = 0 (no unclosed background placeholder or work barrier).
     - DeriveSuccessorId: the successor session id and create/forward operation
       keys are deterministically derived from S0's handoff task, never minted
       afresh on retry.
     - ForwardPending: untaken pending ordinary inputs captured in S0 when the
       handoff task is recorded are forwarded into S1 under derived operation ids.
     - SettleAfterRead: S0 settles its handoff recovery task only after reading
       back S1 created with the continuity baton and all captured pending inputs
       accepted in S1.
     - ForwardStillHeld: inputs already handed to S0's Run when the handoff is
       recorded stay with that Run; the ones it still holds when it ends are
       captured too, and leave S0.
     - SettleAfterRunEnds: S0 settles its handoff task only after the Run that
       handed off has ended, when the captured set is final. *)
EXTENDS Naturals, FiniteSets

CONSTANTS GuardOpenWork, DeriveSuccessorId, ForwardPending, SettleAfterRead,
          ForwardStillHeld, SettleAfterRunEnds, MaxInputs, MaxDrives, MaxCrashes

ASSUME /\ GuardOpenWork \in BOOLEAN /\ DeriveSuccessorId \in BOOLEAN
       /\ ForwardPending \in BOOLEAN /\ SettleAfterRead \in BOOLEAN
       /\ ForwardStillHeld \in BOOLEAN /\ SettleAfterRunEnds \in BOOLEAN
       /\ MaxInputs \in 1..2 /\ MaxDrives \in 2..4 /\ MaxCrashes \in 0..2

SuccIds == 1..MaxDrives
Inputs == 1..MaxInputs

VARIABLES standing,     \* "main" | "handoff" | "child"
          openWork,     \* 0..1: unclosed background work or barrier in S0
          pendingS0,    \* subset of Inputs accepted in S0 and not yet taken
          handedS0,     \* subset of pendingS0 handed to S0's Run and not taken by it
          takenS0,      \* subset of Inputs S0's Run took
          compOutcome,  \* "none" | "completed" | "handoff-advised"
          s0Run,        \* "running" | "completed"
          taskState,    \* "none" | "open" | "settled"
          captured,     \* subset of Inputs captured by S0 handoff task
          created,      \* subset of SuccIds durably created in S1's domain
          batonIn,      \* subset of SuccIds holding S0's continuity baton
          acceptedS1,   \* [SuccIds -> SUBSET Inputs] durably accepted in S1
          s1Awake,      \* subset of SuccIds whose continuation run can open
          drives,       \* 0..MaxDrives drive attempts spent
          live,         \* BOOLEAN: worker process alive
          crashes       \* 0..MaxCrashes

vars == <<standing, openWork, pendingS0, handedS0, takenS0, compOutcome, s0Run, taskState,
          captured, created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>

held == <<handedS0, takenS0>>

CanHandoff == /\ standing \in {"main", "handoff"}
              /\ openWork = 0

Init == /\ standing \in {"main", "handoff", "child"}
        /\ openWork \in {0, 1}
        /\ pendingS0 \in SUBSET Inputs
        /\ handedS0 = {}
        /\ takenS0 = {}
        /\ compOutcome = "none"
        /\ s0Run = "running"
        /\ taskState = "none"
        /\ captured = {}
        /\ created = {}
        /\ batonIn = {}
        /\ acceptedS1 = [id \in SuccIds |-> {}]
        /\ s1Awake = {}
        /\ drives = 0
        /\ live = TRUE
        /\ crashes = 0

(* Late user input arrives at S0 while its Run is still active before handoff. *)
ArrivePending(i) ==
  /\ live /\ s0Run = "running" /\ taskState = "none"
  /\ i \notin pendingS0 /\ i \notin takenS0
  /\ pendingS0' = pendingS0 \cup {i}
  /\ UNCHANGED <<standing, openWork, compOutcome, s0Run, taskState, captured,
                 created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>
  /\ UNCHANGED held

(* S0's Run is handed a pending input; it may take it at a later step, or never. *)
HandOver(i) ==
  /\ live /\ s0Run = "running"
  /\ i \in pendingS0 \ handedS0
  /\ handedS0' = handedS0 \cup {i}
  /\ UNCHANGED <<standing, openWork, pendingS0, takenS0, compOutcome, s0Run, taskState,
                 captured, created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>

TakeInput(i) ==
  /\ live /\ s0Run = "running"
  /\ i \in handedS0
  /\ handedS0' = handedS0 \ {i}
  /\ takenS0' = takenS0 \cup {i}
  /\ pendingS0' = pendingS0 \ {i}
  /\ UNCHANGED <<standing, openWork, compOutcome, s0Run, taskState,
                 captured, created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>

(* ContextCompaction evaluates online distortion sensor when k >= 1. *)
AdviseHandoff ==
  /\ live /\ compOutcome = "none"
  /\ (CanHandoff \/ ~GuardOpenWork)
  /\ compOutcome' = "handoff-advised"
  /\ UNCHANGED <<standing, openWork, pendingS0, s0Run, taskState, captured,
                 created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>
  /\ UNCHANGED held

CompactInSession ==
  /\ live /\ compOutcome = "none"
  /\ compOutcome' = "completed"
  /\ s0Run' = "completed"
  /\ UNCHANGED <<standing, openWork, pendingS0, taskState, captured,
                 created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>
  /\ UNCHANGED held

(* Agent joint commit endCompaction(handoff-advised): the inputs not handed to the Run leave S0 now. *)
RecordHandoffTask ==
  /\ live /\ compOutcome = "handoff-advised" /\ taskState = "none"
  /\ taskState' = "open"
  /\ captured' = pendingS0 \ handedS0
  /\ pendingS0' = handedS0
  /\ UNCHANGED <<standing, openWork, compOutcome, s0Run,
                 created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>
  /\ UNCHANGED held

(* The Run that handed off ends: what it still holds goes with the handoff. *)
EndHandedOffRun ==
  /\ live /\ taskState # "none" /\ s0Run = "running"
  /\ s0Run' = "completed"
  /\ handedS0' = {}
  /\ IF ForwardStillHeld
       THEN /\ captured' = captured \cup handedS0
            /\ pendingS0' = pendingS0 \ handedS0
       ELSE UNCHANGED <<captured, pendingS0>>
  /\ UNCHANGED <<standing, openWork, takenS0, compOutcome, taskState,
                 created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>

(* Drive step 1: create successor main session S1 with continuity baton as initial wake input. *)
DriveCreateSuccessor ==
  /\ live /\ taskState = "open" /\ drives < MaxDrives
  /\ LET target == IF DeriveSuccessorId THEN 1 ELSE drives + 1 IN
     /\ target \in SuccIds
     /\ created' = created \cup {target}
     /\ batonIn' = batonIn \cup {target}
     /\ s1Awake' = s1Awake \cup {target}
     /\ drives' = drives + 1
  /\ UNCHANGED <<standing, openWork, pendingS0, compOutcome, s0Run, taskState,
                 captured, acceptedS1, live, crashes>>
  /\ UNCHANGED held

(* Drive step 2: forward captured untaken pending inputs from S0 into S1 idempotently. *)
DriveForwardInput(id, i) ==
  /\ live /\ taskState = "open" /\ ForwardPending
  /\ id \in created /\ i \in captured /\ i \notin acceptedS1[id]
  /\ acceptedS1' = [acceptedS1 EXCEPT ![id] = @ \cup {i}]
  /\ UNCHANGED <<standing, openWork, pendingS0, compOutcome, s0Run, taskState,
                 captured, created, batonIn, s1Awake, drives, live, crashes>>
  /\ UNCHANGED held

SuccessorReady(id) ==
  /\ id \in created
  /\ id \in batonIn
  /\ captured \subseteq acceptedS1[id]

(* Drive step 3: record ProducerFact(handoff) in S0 once S1 and forwarded inputs are verified. *)
SettleHandoffTask ==
  /\ live /\ taskState = "open"
  /\ ((\E id \in SuccIds : SuccessorReady(id)) \/ ~SettleAfterRead)
  /\ (s0Run = "completed" \/ ~SettleAfterRunEnds)
  /\ taskState' = "settled"
  /\ UNCHANGED <<standing, openWork, pendingS0, compOutcome, s0Run, captured,
                 created, batonIn, acceptedS1, s1Awake, drives, live, crashes>>
  /\ UNCHANGED held

Crash ==
  /\ live /\ crashes < MaxCrashes
  /\ live' = FALSE
  /\ crashes' = crashes + 1
  /\ UNCHANGED <<standing, openWork, pendingS0, compOutcome, s0Run, taskState,
                 captured, created, batonIn, acceptedS1, s1Awake, drives>>
  /\ UNCHANGED held

Recover ==
  /\ ~live
  /\ live' = TRUE
  /\ UNCHANGED <<standing, openWork, pendingS0, compOutcome, s0Run, taskState,
                 captured, created, batonIn, acceptedS1, s1Awake, drives, crashes>>
  /\ UNCHANGED held

Done ==
  /\ (compOutcome = "completed" \/ taskState = "settled")
  /\ UNCHANGED vars

Next ==
  \/ (\E i \in Inputs : ArrivePending(i))
  \/ (\E i \in Inputs : HandOver(i))
  \/ (\E i \in Inputs : TakeInput(i))
  \/ AdviseHandoff
  \/ CompactInSession
  \/ RecordHandoffTask
  \/ EndHandedOffRun
  \/ DriveCreateSuccessor
  \/ (\E id \in SuccIds, i \in Inputs : DriveForwardInput(id, i))
  \/ SettleHandoffTask
  \/ Crash
  \/ Recover
  \/ Done

Spec == Init /\ [][Next]_vars

FairSpec ==
  /\ Spec
  /\ WF_vars(Recover)
  /\ WF_vars(AdviseHandoff)
  /\ WF_vars(CompactInSession)
  /\ WF_vars(RecordHandoffTask)
  /\ WF_vars(EndHandedOffRun)
  /\ WF_vars(DriveCreateSuccessor)
  /\ (\A id \in SuccIds, i \in Inputs : WF_vars(DriveForwardInput(id, i)))
  /\ WF_vars(SettleHandoffTask)

TypeOK ==
  /\ standing \in {"main", "handoff", "child"}
  /\ openWork \in {0, 1}
  /\ pendingS0 \subseteq Inputs
  /\ handedS0 \subseteq pendingS0
  /\ takenS0 \subseteq Inputs
  /\ compOutcome \in {"none", "completed", "handoff-advised"}
  /\ s0Run \in {"running", "completed"}
  /\ taskState \in {"none", "open", "settled"}
  /\ captured \subseteq Inputs
  /\ created \subseteq SuccIds
  /\ batonIn \subseteq created
  /\ s1Awake \subseteq created
  /\ drives \in 0..MaxDrives
  /\ live \in BOOLEAN
  /\ crashes \in 0..MaxCrashes

(* I-5: child sessions and sessions with open work or barriers never hand off. *)
NoHandoffWithOpenWork ==
  (compOutcome = "handoff-advised" \/ taskState # "none") => CanHandoff

(* I-6a: retries and crashes never create more than one successor session. *)
AtMostOneSuccessor ==
  Cardinality(created) <= 1

(* I-6b: every created successor holds the continuity baton and wake eligibility. *)
BatonAnchoredToOrigin ==
  /\ created = batonIn
  /\ created = s1Awake

(* I-6c: settling the handoff task guarantees S1 exists with baton and all captured pending inputs. *)
NoDroppedPendingInputs ==
  (taskState = "settled") =>
    (\E id \in created : id \in batonIn /\ captured \subseteq acceptedS1[id])

(* I-6d: an input S0's Run took is never forwarded into S1 as well. *)
NoInputTwice ==
  \A id \in SuccIds : acceptedS1[id] \cap takenS0 = {}

(* I-6e: once the handoff settles and its Run has ended, no input accepted before it waits in S0. *)
NoInputLeftBehind ==
  (taskState = "settled" /\ s0Run = "completed") => pendingS0 = {}

(* Liveness: every advised handoff eventually settles cleanly with S0 completed and S1 ready. *)
EventuallyHandedOff ==
  (compOutcome = "handoff-advised") ~>
    (s0Run = "completed" /\ taskState = "settled" /\ Cardinality(created) = 1)
==============================================================================
