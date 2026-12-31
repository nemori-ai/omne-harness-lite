------------------------- MODULE ControlPropagation -------------------------
(* C3 control propagation (SPEC C3, S5) interleaved with the per-session serial
   lane (SR-2), the S1 advance of a successor Run, and instance close.
   One session, one control operation, three execution identities:
   e1 is the original execution of Run R1, e1b a replacement execution of R1,
   e2 the execution of the successor Run R2. *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS MaxReplays, Kind, HeldSeat, Bugs
BugNames == {"outbound-in-serial", "close-waits-outbound", "gives-up",
             "skip-query", "no-propagating-filter", "no-unique-association",
             "ignore-stopped", "backoff-in-lane", "hot-again", "say-each",
             "count-tries"}
ASSUME /\ MaxReplays \in Nat /\ MaxReplays >= 1
       /\ Kind \in {"cancel-run", "stop-call"}
       /\ HeldSeat \in BOOLEAN
       /\ Bugs \subseteq BugNames

VARIABLES
  cstate,         \* the control in the snapshot: propagating | reconciled
  run1, run2,     \* R1 active | terminal; R2 none | started
  replaced,       \* a second execution e1b of R1 exists in the snapshot
  lane,           \* the serial lane of the session, FIFO, head is the holder
  ctl,            \* the C3 task: idle | queued | reading | sending | querying | waiting
  phase,          \* replay record: send | query | stopped
  waits,          \* replay.waits, how often the task has waited, up to one past MaxReplays
  sends,          \* outbound control sends so far, counted as far
  burst,          \* rounds since the last wait
  said,           \* times the control was reported as still owed
  outbound,       \* the outbound in flight: none | control | query
  target,         \* the execution the outbound in flight carries
  pendingUnknown, \* a send ended commit-unknown and no query has settled it
  committed,      \* a query answered committed
  adv,            \* the S1/C2 task of the successor Run: idle | queued | backoff
  seat,           \* the execution slot of the Agent: held by R1 | free
  closed,         \* lifecycle.close started
  closeDone,      \* lifecycle.close returned
  assocSafe,      \* observation: every outbound carried the unique original execution
  replaySafe      \* observation: every round started while the control was propagating

vars == <<cstate, run1, run2, replaced, lane, ctl, phase, waits, sends, burst, said,
          outbound, target, pendingUnknown, committed, adv, seat, closed, closeDone,
          assocSafe, replaySafe>>

Executions == {"e1", "e1b", "e2"}
Holders == {"control", "advance"}
R1Executions == {"e1"} \cup (IF replaced THEN {"e1b"} ELSE {})
Unique == Cardinality(R1Executions) = 1
(* originalExecution: cancel-run needs exactly one execution of R1; stop-call
   needs the initiating attempt's execution to be that one execution. *)
Candidates ==
  IF Unique THEN {"e1"}
  ELSE IF Kind = "cancel-run" /\ "no-unique-association" \in Bugs THEN R1Executions
  ELSE {}
Propagating == cstate = "propagating" \/ "no-propagating-filter" \in Bugs
(* MaxReplays is the first wait of the longest length. The number of tries has no limit; the
   gives-up defect stops there. *)
Allowed == "gives-up" \notin Bugs \/ waits < MaxReplays
Counted(n) == IF n > MaxReplays THEN n ELSE n + 1
(* Waits are counted, and the first of the longest is said. The count-tries defect counts rounds
   instead: the round that is made at once can carry the count past MaxReplays with nothing said. *)
WaitsNow == IF "count-tries" \in Bugs THEN waits ELSE Counted(waits)
Owed == IF WaitsNow = MaxReplays \/ ("say-each" \in Bugs /\ WaitsNow > MaxReplays)
          THEN (IF said > 1 THEN said ELSE said + 1) ELSE said
InLane(who) == \E i \in 1..Len(lane) : lane[i] = who
HeadIs(who) == lane # <<>> /\ Head(lane) = who
Released == IF HeadIs("control") THEN Tail(lane) ELSE lane
Wait == ctl' = "waiting" /\ lane' = Released /\ waits' = WaitsNow /\ said' = Owed
NoWait == UNCHANGED <<waits, said>>
(* The task may stop waiting for an unanswered outbound at close. *)
Abandonable == "outbound-in-serial" \notin Bugs /\ "close-waits-outbound" \notin Bugs

Init ==
  /\ cstate = "propagating"
  /\ run1 = IF Kind = "cancel-run" THEN "terminal" ELSE "active"
  /\ run2 = "none"
  /\ replaced = FALSE
  /\ lane = <<>>
  /\ ctl = "idle"
  /\ phase = "send"
  /\ waits = 0
  /\ sends = 0
  /\ burst = 0
  /\ said = 0
  /\ outbound = "none"
  /\ target = "none"
  /\ pendingUnknown = FALSE
  /\ committed = FALSE
  /\ adv = "idle"
  /\ seat = IF HeldSeat THEN "held" ELSE "free"
  /\ closed = FALSE
  /\ closeDone = FALSE
  /\ assocSafe = TRUE
  /\ replaySafe = TRUE

-----------------------------------------------------------------------------
(* C3 task: trigger, discovery and launch collapse into one action. *)
Launch ==
  /\ ~closed /\ ctl = "idle" /\ Allowed /\ Propagating
  /\ (phase # "stopped" \/ "ignore-stopped" \in Bugs)
  /\ ctl' = "queued"
  /\ lane' = Append(lane, "control")
  /\ UNCHANGED <<cstate, run1, run2, replaced, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

(* scheduling.serial hands the lane to the task. *)
BeginRead ==
  /\ ctl = "queued" /\ HeadIs("control")
  /\ ctl' = "reading"
  /\ UNCHANGED <<cstate, run1, run2, replaced, lane, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

(* step: read the snapshot, no propagating control or no unique association, stop. *)
Stop ==
  /\ ctl = "reading"
  /\ closed \/ ~Propagating \/ Candidates = {}
  /\ ctl' = "idle"
  /\ lane' = Tail(lane)
  /\ UNCHANGED <<cstate, run1, run2, replaced, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

(* step: one round, one outbound. The correct design releases the lane here;
   the outbound-in-serial defect keeps it until the outbound answers. *)
Send ==
  /\ ctl = "reading"
  /\ ~closed /\ Propagating /\ Candidates # {}
  /\ \E e \in Candidates :
       /\ target' = e
       /\ assocSafe' = (assocSafe /\ Unique /\ e = "e1")
  /\ waits' = IF "count-tries" \in Bugs THEN Counted(waits) ELSE waits
  /\ burst' = burst + 1
  /\ replaySafe' = (replaySafe /\ cstate = "propagating")
  /\ IF phase = "query"
       THEN outbound' = "query" /\ ctl' = "querying" /\ sends' = sends
       ELSE outbound' = "control" /\ ctl' = "sending" /\ sends' = Counted(sends)
  /\ lane' = IF "outbound-in-serial" \in Bugs THEN lane ELSE Tail(lane)
  /\ UNCHANGED <<cstate, run1, run2, replaced, phase, pendingUnknown, committed,
       adv, seat, closed, closeDone, said>>

(* 'again': the loop checks closed, then enters the lane again; twice in a row it waits first. *)
Again ==
  IF closed THEN ctl' = "idle" /\ lane' = Released /\ NoWait
  ELSE IF burst > 1 /\ "hot-again" \notin Bugs
    THEN Wait
    ELSE ctl' = "queued" /\ lane' = Append(Released, "control") /\ NoWait

(* The Agent answers port.control. An answer to an abandoned outbound is dropped. *)
Answered == outbound' = "none" /\ target' = "none"
RespondControl(r) ==
  /\ outbound = "control"
  /\ IF ctl # "sending"
       THEN Answered /\ UNCHANGED <<ctl, phase, lane, pendingUnknown, waits, said>>
       ELSE
         CASE r = "ok" \/ r = "busy" ->
                /\ Answered /\ Wait
                /\ UNCHANGED <<phase, pendingUnknown>>
           [] r = "rejected" ->
                /\ Answered /\ phase' = "stopped" /\ ctl' = "idle" /\ lane' = Released
                /\ UNCHANGED <<pendingUnknown, waits, said>>
           [] r = "commit-unknown" ->
                /\ pendingUnknown' = TRUE
                /\ IF closed
                     THEN Answered /\ phase' = "query" /\ ctl' = "idle" /\ lane' = Released /\ NoWait
                   ELSE IF "skip-query" \in Bugs
                     THEN Answered /\ phase' = "send" /\ Wait
                   ELSE /\ outbound' = "query" /\ phase' = "query" /\ ctl' = "querying"
                        /\ UNCHANGED <<lane, target, waits, said>>
  /\ UNCHANGED <<cstate, run1, run2, replaced, sends, committed, adv,
       seat, closed, closeDone, assocSafe, replaySafe, burst>>

(* The Agent answers port.query. commit-unknown of the same round is asked here too,
   so the in-flight query keeps the target and, under the defect, the lane. *)
RespondQuery(r) ==
  /\ outbound = "query"
  /\ outbound' = "none"
  /\ target' = "none"
  /\ IF ctl # "querying"
       THEN UNCHANGED <<ctl, phase, lane, pendingUnknown, committed, waits, said>>
       ELSE
         CASE r = "committed" ->
                /\ committed' = TRUE /\ pendingUnknown' = FALSE
                /\ phase' = "stopped" /\ ctl' = "idle" /\ lane' = Released /\ NoWait
           [] r = "unknown" ->
                /\ phase' = "query" /\ Wait
                /\ UNCHANGED <<pendingUnknown, committed>>
           [] r = "excluded" ->
                /\ pendingUnknown' = FALSE /\ phase' = "send" /\ Again
                /\ UNCHANGED committed
  /\ UNCHANGED <<cstate, run1, run2, replaced, sends, adv, seat, closed,
       closeDone, assocSafe, replaySafe, burst>>

(* scheduling.wait elapsed, or returned false because the instance closed. *)
EndWait ==
  /\ ctl = "waiting"
  /\ burst' = 0
  /\ IF closed \/ ~Allowed
       THEN ctl' = "idle" /\ UNCHANGED lane
       ELSE ctl' = "queued" /\ lane' = Append(lane, "control")
  /\ UNCHANGED <<cstate, run1, run2, replaced, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, said>>

(* At close the task stops waiting for the outbound. The outbound stays in flight. *)
AbandonOutbound ==
  /\ closed /\ ctl \in {"sending", "querying"} /\ Abandonable
  /\ ctl' = "idle"
  /\ UNCHANGED <<cstate, run1, run2, replaced, lane, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

-----------------------------------------------------------------------------
(* S1 wakes for the successor Run once R1 is terminal and hands C2 to the lane. *)
TriggerAdvance ==
  /\ ~closed /\ adv = "idle" /\ run1 = "terminal" /\ run2 = "none"
  /\ adv' = "queued"
  /\ lane' = Append(lane, "advance")
  /\ UNCHANGED <<cstate, run1, run2, replaced, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

(* openRun inside the lane: startRun and invoke, abstracted to one answered step.
   A slot still held by R1 answers busy: the task waits and tries again. The correct
   design leaves the lane for that wait; the backoff-in-lane defect keeps it. The
   delays do not run out here: running out only ends the defect after their sum. *)
OpenRun ==
  /\ adv = "queued" /\ HeadIs("advance")
  /\ IF ~closed /\ seat = "held"
       THEN /\ adv' = "backoff" /\ run2' = run2
            /\ lane' = IF "backoff-in-lane" \in Bugs THEN lane ELSE Tail(lane)
       ELSE /\ adv' = "idle" /\ run2' = (IF closed THEN run2 ELSE "started")
            /\ lane' = Tail(lane)
  /\ UNCHANGED <<cstate, run1, replaced, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

(* The delay elapsed, or close ended the wait. *)
EndBackoff ==
  /\ adv = "backoff"
  /\ IF closed
       THEN adv' = "idle" /\ lane' = (IF InLane("advance") THEN Tail(lane) ELSE lane)
       ELSE adv' = "queued" /\ lane' = (IF InLane("advance") THEN lane ELSE Append(lane, "advance"))
  /\ UNCHANGED <<cstate, run1, run2, replaced, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

-----------------------------------------------------------------------------
RequestClose ==
  /\ ~closed
  /\ closed' = TRUE
  /\ UNCHANGED <<cstate, run1, run2, replaced, lane, ctl, phase, waits, sends,
       outbound, target, pendingUnknown, committed, adv, seat, closeDone, assocSafe, replaySafe, burst, said>>

(* lifecycle.close returns when every spawned task has settled. *)
CloseDone ==
  /\ closed /\ ~closeDone /\ ctl = "idle" /\ adv = "idle"
  /\ closeDone' = TRUE
  /\ UNCHANGED <<cstate, run1, run2, replaced, lane, ctl, phase, waits, sends,
       outbound, target, pendingUnknown, committed, adv, seat, closed, assocSafe, replaySafe, burst, said>>

(* Environment: receive(control) reconciles the control; a replacement execution
   of R1 appears; R1 reaches a terminal state by a normal interpretation. *)
Reconcile ==
  /\ cstate = "propagating"
  /\ cstate' = "reconciled"
  /\ UNCHANGED <<run1, run2, replaced, lane, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

Replace ==
  /\ ~replaced
  /\ replaced' = TRUE
  /\ UNCHANGED <<cstate, run1, run2, lane, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

(* R1's driver leaves the slot once the Agent heard the control. *)
Leave ==
  /\ seat = "held" /\ sends > 0
  /\ seat' = "free"
  /\ UNCHANGED <<cstate, run1, run2, replaced, lane, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, closed, closeDone, assocSafe, replaySafe, burst, said>>

FinishRun1 ==
  /\ run1 = "active"
  /\ run1' = "terminal"
  /\ UNCHANGED <<cstate, run2, replaced, lane, ctl, phase, waits, sends, outbound,
       target, pendingUnknown, committed, adv, seat, closed, closeDone, assocSafe, replaySafe, burst, said>>

-----------------------------------------------------------------------------
Internal == Launch \/ BeginRead \/ Stop \/ Send \/ EndWait \/ AbandonOutbound
            \/ TriggerAdvance \/ OpenRun \/ EndBackoff \/ CloseDone
Environment == RequestClose \/ Reconcile \/ Replace \/ FinishRun1 \/ Leave
               \/ (\E r \in {"ok", "busy", "rejected", "commit-unknown"} : RespondControl(r))
               \/ (\E r \in {"committed", "unknown", "excluded"} : RespondQuery(r))
Next == Internal \/ Environment

(* Weak fairness on the scheduler and the task; none on the Agent's answers, so
   every behavior in which an outbound never answers is explored. *)
InternalFairness ==
  /\ WF_vars(Launch) /\ WF_vars(BeginRead) /\ WF_vars(Stop) /\ WF_vars(Send)
  /\ WF_vars(EndWait) /\ WF_vars(AbandonOutbound)
  /\ WF_vars(TriggerAdvance) /\ WF_vars(OpenRun) /\ WF_vars(EndBackoff)
  /\ WF_vars(CloseDone)
Spec == Init /\ [][Next]_vars /\ InternalFairness

-----------------------------------------------------------------------------
TypeOK ==
  /\ cstate \in {"propagating", "reconciled"}
  /\ run1 \in {"active", "terminal"} /\ run2 \in {"none", "started"}
  /\ replaced \in BOOLEAN
  /\ lane \in Seq(Holders) /\ Len(lane) <= 2
  /\ ctl \in {"idle", "queued", "reading", "sending", "querying", "waiting"}
  /\ phase \in {"send", "query", "stopped"}
  /\ waits \in 0..(MaxReplays + 1) /\ sends \in 0..(MaxReplays + 1)
  /\ burst \in Nat /\ said \in 0..2
  /\ outbound \in {"none", "control", "query"}
  /\ target \in Executions \cup {"none"}
  /\ (outbound = "none") <=> (target = "none")
  /\ (ctl \in {"sending", "querying"}) => outbound # "none"
  /\ pendingUnknown \in BOOLEAN /\ committed \in BOOLEAN
  /\ adv \in {"idle", "queued", "backoff"} /\ seat \in {"held", "free"}
  /\ closed \in BOOLEAN /\ closeDone \in BOOLEAN /\ (closeDone => closed)
  /\ assocSafe \in BOOLEAN /\ replaySafe \in BOOLEAN

LaneConsistent ==
  /\ (ctl \in {"queued", "reading"}) => InLane("control")
  /\ (ctl \in {"idle", "waiting"}) => ~InLane("control")
  /\ (ctl = "reading") => HeadIs("control")
  /\ (adv = "queued") => InLane("advance")
  /\ (adv = "idle") => ~InLane("advance")
  /\ ("outbound-in-serial" \notin Bugs) => ((ctl \in {"sending", "querying"}) => ~InLane("control"))

(* The wait of a retry holds nothing the other side needs in order to give way. *)
BackoffLeavesLane == (adv = "backoff") => ~InLane("advance")

(* P1 safety *)
TargetSafe == assocSafe
QueryBeforeResend == pendingUnknown => outbound # "control"
NoSendAfterCommitted == committed => (phase = "stopped" /\ ctl = "idle" /\ outbound = "none")
(* A wait lies between any two rounds, but for the one that follows an excluded commit at once. *)
Paced == burst <= 2
SaidOnce == said <= 1
SaidByTheCap == (ctl = "waiting" /\ waits >= MaxReplays) => said >= 1
(* P3 *)
ReplayOnlyWhilePropagating == replaySafe
(* Only internal actions count: the environment can always request close, so before close ENABLED
   Next would always hold. The literal form closeDone \/ ENABLED Internal fails
   in resting states that wait for an Agent answer or for the environment. After close
   was requested there is nothing left to wait for, so the form below is the one that holds. *)
NoInternalDeadlock == closed => (closeDone \/ ENABLED Internal)

(* P2 liveness, checked without any fairness on the Agent's answers *)
SuccessorProgress ==
  (run1 = "terminal" /\ seat = "free" /\ ~closed) ~> (run2 = "started" \/ closed)
(* The control R1's driver must hear before it leaves goes out although R2 is waiting for the slot. *)
ControlGetsOut ==
  (Propagating /\ ~closed) ~> (sends > 0 \/ cstate = "reconciled" \/ replaced \/ closed)
CloseProgress == closed ~> closeDone
(* However often it was tried, a control that still propagates is not left with nobody sending it. *)
KeepsSending ==
  (ctl = "idle" /\ Propagating /\ phase # "stopped" /\ Unique /\ ~closed)
    ~> (ctl # "idle" \/ cstate = "reconciled" \/ ~Unique \/ closed)
=============================================================================
