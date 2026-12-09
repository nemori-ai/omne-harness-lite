--------------------------- MODULE ControlAfterEnd ---------------------------
(* One execution, one of its foreground calls, and up to two controls that await
   that call. The only evidence that a stop of the call was made comes in the
   events of the execution, and its end is its last event. Once Session read
   through the end no stop can be recorded any more: the control is released.
   Two places apply the rule. The commit that reads the end releases the
   controls that stand then. A control asked later is refused by the Agent for
   good, and the coordinator hands that refusal to Session, which judges from
   its own index whether the execution is read out.
   Bugs each break one part and are caught by one property. *)
EXTENDS Naturals

CONSTANTS Controls, Bugs
BugNames == {"no-edge", "refusal-only-stops", "trust-refusal"}
ASSUME Bugs \subseteq BugNames

VARIABLES
  exec,     \* the execution as its Agent holds it: "running" | "ended"
  stopped,  \* the Agent recorded a stop of the call in an event
  read,     \* how far Session read: "none" | "stop" | "end"
  state,    \* each control: "none" | "propagating" | "reconciled"
  replay    \* each control's propagation task: "send" | "stopped"

vars == <<exec, stopped, read, state, replay>>

ReadOut == read = "end"
Asked(c) == state[c] = "propagating"

Init ==
  /\ exec = "running" /\ stopped = FALSE /\ read = "none"
  /\ state = [c \in Controls |-> "none"]
  /\ replay = [c \in Controls |-> "send"]

(* A person or an agent asks: the call is still out, so the control awaits it. *)
Ask(c) ==
  /\ state[c] = "none"
  /\ state' = [state EXCEPT ![c] = "propagating"]
  /\ UNCHANGED <<exec, stopped, read, replay>>

(* The Agent of a running execution takes the control and records the stop. *)
Deliver(c) ==
  /\ Asked(c) /\ replay[c] = "send" /\ exec = "running"
  /\ stopped' = TRUE
  /\ UNCHANGED <<exec, read, state, replay>>

(* The execution ends, whether its loop closed it or its Agent abandoned it. *)
End ==
  /\ exec = "running" /\ exec' = "ended"
  /\ UNCHANGED <<stopped, read, state, replay>>

(* Session reads the event of the stop: every control that awaits the call is confirmed. *)
ReadStop ==
  /\ stopped /\ read = "none" /\ read' = "stop"
  /\ state' = [c \in Controls |-> IF Asked(c) THEN "reconciled" ELSE state[c]]
  /\ UNCHANGED <<exec, stopped, replay>>

(* Session reads the end, after every event before it. That commit releases the controls. *)
ReadEnd ==
  /\ exec = "ended" /\ read # "end" /\ (stopped => read = "stop")
  /\ read' = "end"
  /\ state' = IF "no-edge" \in Bugs THEN state
              ELSE [c \in Controls |-> IF Asked(c) THEN "reconciled" ELSE state[c]]
  /\ UNCHANGED <<exec, stopped, replay>>

(* The Agent of an ended execution refuses the control for good. The coordinator
   hands the refusal to Session and stops sending. Session releases the control
   only if its own index says the execution is read out. *)
Refused(c) ==
  /\ Asked(c) /\ replay[c] = "send" /\ exec = "ended"
  /\ replay' = [replay EXCEPT ![c] = "stopped"]
  /\ state' = IF "refusal-only-stops" \in Bugs THEN state
              ELSE IF ReadOut \/ "trust-refusal" \in Bugs
                   THEN [state EXCEPT ![c] = "reconciled"]
                   ELSE state
  /\ UNCHANGED <<exec, stopped, read>>

Next ==
  \/ End \/ ReadStop \/ ReadEnd
  \/ \E c \in Controls : Ask(c) \/ Deliver(c) \/ Refused(c)

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(End) /\ WF_vars(ReadStop) /\ WF_vars(ReadEnd)
  /\ \A c \in Controls : WF_vars(Refused(c))

TypeOK ==
  /\ exec \in {"running", "ended"} /\ stopped \in BOOLEAN
  /\ read \in {"none", "stop", "end"}
  /\ state \in [Controls -> {"none", "propagating", "reconciled"}]
  /\ replay \in [Controls -> {"send", "stopped"}]

(* A control is reconciled on what Session read: the stop itself, or the end after which none can come. *)
ReconciledOnWhatWasRead == \A c \in Controls : state[c] = "reconciled" => read # "none"

(* No control waits for ever. *)
EveryControlSettles == \A c \in Controls : Asked(c) ~> state[c] = "reconciled"
=============================================================================
