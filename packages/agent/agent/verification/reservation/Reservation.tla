--------------------------- MODULE Reservation ---------------------------
(* One runtime's execution slot (Agent SPEC「受理、恢复与接管」, 可替换的环「其余规则同样成立」):
   admission and its unknown commit, a drive's commits and end, handover, quiesce and drain. *)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Execs, Bad, MaxEvents
None == "none"

VARIABLES slot, drives, commit, ending, asked, drain, registered, events,
          unknownOpen, admittedDraining, startedDrained
vars == <<slot, drives, commit, ending, asked, drain, registered, events,
          unknownOpen, admittedDraining, startedDrained>>

Init ==
  /\ slot = [kind |-> "free", exec |-> None]
  /\ drives = [e \in Execs |-> 0]
  /\ commit = "settled" /\ ending = FALSE /\ asked = FALSE
  /\ drain = "none" /\ registered = TRUE /\ events = 0
  /\ unknownOpen = {} /\ admittedDraining = FALSE /\ startedDrained = FALSE

Spent == events' = events + 1
Budget == events < MaxEvents
Free == [kind |-> "free", exec |-> None]

\* What state() reports: idle only for an empty slot (a slot admitting reports reserved).
Report == IF slot.kind = "free" \/ (Bad = "HideAdmitting" /\ slot.kind = "admitting") THEN "idle"
          ELSE IF slot.kind = "occupied" THEN "occupied" ELSE "reserved"

\* The drive in the slot leaves it: its execution is no longer driven here, and a handover waiting on it is answered.
Leave(answer) ==
  /\ drives' = [drives EXCEPT ![slot.exec] = @ - 1]
  /\ slot' = Free
  /\ commit' = "settled" /\ ending' = FALSE
  /\ asked' = IF answer THEN FALSE ELSE asked

Drive(e) ==
  /\ slot' = [kind |-> "occupied", exec |-> e]
  /\ drives' = [drives EXCEPT ![e] = @ + 1]
  /\ commit' = "settled" /\ ending' = FALSE
  /\ startedDrained' = (startedDrained \/ drain = "drained")

\* invoke with a new operation: guard, drain and slot are judged before the first await.
Admit(e) ==
  /\ Budget /\ Spent
  /\ drain = "none" \/ (Bad = "LateDrainFlag" /\ drain = "checking")
  /\ slot.kind = "free" \/ (Bad = "ManySlots" /\ slot.kind = "occupied" /\ slot.exec # e)
  /\ slot' = [kind |-> "admitting", exec |-> e]
  /\ admittedDraining' = (admittedDraining \/ drain # "none")
  /\ UNCHANGED <<drives, commit, ending, asked, drain, registered, unknownOpen, startedDrained>>

\* The Journal answers the open: committed, definitely not, or unknown (kept in the slot and retried as asked).
AdmitLands(r) ==
  /\ slot.kind = "admitting"
  /\ CASE r = "ok" ->
            /\ Drive(slot.exec)
            /\ UNCHANGED <<asked, unknownOpen>>
       [] r = "refused" ->
            /\ slot' = Free
            /\ UNCHANGED <<drives, commit, ending, asked, unknownOpen, startedDrained>>
       [] r = "unknown" ->
            /\ slot' = IF Bad = "ForgetUnknown" THEN Free ELSE [slot EXCEPT !.kind = "reserved"]
            /\ unknownOpen' = unknownOpen \cup {slot.exec}
            /\ UNCHANGED <<drives, commit, ending, asked, startedDrained>>
  /\ UNCHANGED <<drain, registered, events, admittedDraining>>

\* The same operation asks the same again: recognised before any drain check, as it is no new admission.
Recognise(r) ==
  /\ slot.kind = "reserved"
  /\ unknownOpen' = unknownOpen \ {slot.exec}
  /\ CASE r = "ok" -> Drive(slot.exec) /\ UNCHANGED asked
       [] r = "refused" -> slot' = Free /\ UNCHANGED <<drives, commit, ending, asked, startedDrained>>
  /\ UNCHANGED <<drain, registered, events, admittedDraining>>

Resume(e) ==
  /\ Budget /\ Spent
  /\ drain = "none" /\ slot.kind = "free"
  /\ Drive(e)
  /\ UNCHANGED <<asked, drain, registered, unknownOpen, admittedDraining>>

\* A drive steps between two wakes: no new commit and no end once a handover waits.
BeginCommit ==
  /\ Budget /\ Spent
  /\ slot.kind = "occupied" /\ commit = "settled" /\ ~ending /\ ~asked
  /\ commit' = "inflight"
  /\ UNCHANGED <<slot, drives, ending, asked, drain, registered, unknownOpen, admittedDraining, startedDrained>>

CommitLands(r) ==
  /\ commit = "inflight"
  /\ commit' = r
  /\ UNCHANGED <<slot, drives, ending, asked, drain, registered, events, unknownOpen, admittedDraining, startedDrained>>

CommitRecognised ==
  /\ commit = "unknown"
  /\ commit' = "settled"
  /\ UNCHANGED <<slot, drives, ending, asked, drain, registered, events, unknownOpen, admittedDraining, startedDrained>>

BeginEnd ==
  /\ Budget /\ Spent
  /\ slot.kind = "occupied" /\ commit = "settled" /\ ~ending /\ ~asked
  /\ ending' = TRUE
  /\ UNCHANGED <<slot, drives, commit, asked, drain, registered, unknownOpen, admittedDraining, startedDrained>>

EndLands ==
  /\ slot.kind = "occupied" /\ ending
  /\ Leave(TRUE)
  /\ UNCHANGED <<drain, registered, events, unknownOpen, admittedDraining, startedDrained>>

\* A drive that stops (refused, yielded, lost) or throws gives the slot back; a waiting handover is answered either way.
Stops ==
  /\ Budget /\ Spent
  /\ slot.kind = "occupied" /\ commit = "settled" /\ ~ending
  /\ Leave(TRUE)
  /\ UNCHANGED <<drain, registered, unknownOpen, admittedDraining, startedDrained>>

Throws ==
  /\ Budget /\ Spent
  /\ slot.kind = "occupied"
  /\ Leave(Bad # "ThrowUnanswered")
  /\ UNCHANGED <<drain, registered, unknownOpen, admittedDraining, startedDrained>>

\* A handover (Session's, or the quiesce's for the execution it drives) waits at the drive.
Ask ==
  /\ slot.kind = "occupied" /\ ~asked
  /\ drain = "draining" \/ (Budget /\ drain = "none")
  /\ asked' = TRUE
  /\ events' = IF drain = "draining" THEN events ELSE events + 1
  /\ UNCHANGED <<slot, drives, commit, ending, drain, registered, unknownOpen, admittedDraining, startedDrained>>

\* Handed over once the commit under way has landed; refused while ending; unresolved on an unknown commit.
HandOver ==
  /\ asked /\ slot.kind = "occupied" /\ commit = "settled" /\ ~ending
  /\ Leave(TRUE)
  /\ UNCHANGED <<drain, registered, events, unknownOpen, admittedDraining, startedDrained>>

Unhanded ==
  /\ asked /\ (ending \/ commit = "unknown")
  /\ asked' = FALSE
  /\ UNCHANGED <<slot, drives, commit, ending, drain, registered, events, unknownOpen, admittedDraining, startedDrained>>

\* A quiesce counts as draining from its access check on; a refused check lifts it again.
Quiesce ==
  /\ Budget /\ Spent /\ drain = "none"
  /\ drain' = "checking"
  /\ UNCHANGED <<slot, drives, commit, ending, asked, registered, unknownOpen, admittedDraining, startedDrained>>

QuiesceChecked(passed) ==
  /\ drain = "checking"
  /\ drain' = IF passed THEN "draining" ELSE "none"
  /\ UNCHANGED <<slot, drives, commit, ending, asked, registered, events, unknownOpen, admittedDraining, startedDrained>>

\* Drained only once the slot is empty (an admission under way first has its outcome); the registration goes with it.
Drained ==
  /\ drain = "draining"
  /\ slot.kind = "free" \/ (Bad = "DrainIgnoresAdmitting" /\ slot.kind = "admitting")
  /\ drain' = "drained" /\ registered' = FALSE
  /\ UNCHANGED <<slot, drives, commit, ending, asked, events, unknownOpen, admittedDraining, startedDrained>>

Next ==
  \/ \E e \in Execs : Admit(e) \/ Resume(e)
  \/ \E r \in {"ok", "refused", "unknown"} : AdmitLands(r)
  \/ \E r \in {"ok", "refused"} : Recognise(r)
  \/ BeginCommit \/ \E r \in {"settled", "unknown"} : CommitLands(r)
  \/ CommitRecognised \/ BeginEnd \/ EndLands \/ Stops \/ Throws
  \/ Ask \/ HandOver \/ Unhanded
  \/ Quiesce \/ \E p \in BOOLEAN : QuiesceChecked(p)
  \/ Drained

Spec == Init /\ [][Next]_vars
LiveSpec ==
  Spec /\ WF_vars(\E r \in {"settled", "unknown"} : CommitLands(r)) /\ WF_vars(CommitRecognised)
       /\ WF_vars(EndLands) /\ WF_vars(HandOver) /\ WF_vars(Unhanded)

TypeOK ==
  /\ slot.kind \in {"free", "admitting", "reserved", "occupied"} /\ slot.exec \in Execs \cup {None}
  /\ drives \in [Execs -> 0..2] /\ commit \in {"settled", "inflight", "unknown"}
  /\ ending \in BOOLEAN /\ asked \in BOOLEAN /\ registered \in BOOLEAN
  /\ drain \in {"none", "checking", "draining", "drained"} /\ unknownOpen \subseteq Execs

\* At most one drive in a runtime, and it drives the execution in the slot.
OneDrive == \A e \in Execs : drives[e] <= 1 /\ (drives[e] = 1 => slot = [kind |-> "occupied", exec |-> e])
UnknownKeepsSlot == \A e \in unknownOpen : slot = [kind |-> "reserved", exec |-> e]
NoAdmissionWhileDraining == ~admittedDraining
NoRetiredWork ==
  /\ ~startedDrained
  /\ drain = "drained" => slot.kind = "free" /\ ~registered
ReportTruthful == Report = "idle" => slot.kind = "free"
HandoverAnswered == asked ~> ~asked
=============================================================================
