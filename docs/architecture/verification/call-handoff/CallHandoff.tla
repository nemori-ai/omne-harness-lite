----------------------------- MODULE CallHandoff -----------------------------
(***************************************************************************)
(* A call handed from a session unit to an execution slot in another       *)
(* worker process. Each side writes only its own domain: the session       *)
(* domain records the intent, the cancel and the consumption; the call     *)
(* domain records the acceptance and the outcome. A message between the    *)
(* two processes is an external effect, so it leaves only after the fact   *)
(* it carries is durable.                                                  *)
(*                                                                         *)
(* The caller addresses the callee by call identity, and the callee        *)
(* addresses the result to the session by consumer reference, so the      *)
(* result reaches whichever process holds the session now. Either process  *)
(* may crash; a crash loses its memory and the messages in transit to it.  *)
(* A crashed session unit is re-held (UnitOwnership) and re-offers its     *)
(* open calls by identity, which doubles as the query for their outcome.   *)
(* A crashed slot closes its accepted calls as unknown on restart.         *)
(*                                                                         *)
(* A human-intervention card is the same shape: the card is the accepted  *)
(* call, the answer is the result, closing the card is the cancel.         *)
(*                                                                         *)
(* Negative flags:                                                         *)
(*   NoGate               an offer may leave before its intent is durable  *)
(*   NoDedup              the slot starts the call again on a duplicate    *)
(*   ConsumeByArrival     the session records every arriving result        *)
(*   ReexecuteOnRecovery  the slot runs an accepted call again on restart  *)
(*   NoTombstone          a cancel that arrives before the offer is lost   *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Steps, MaxAttempts, MaxSessCrashes, MaxSlotCrashes, MaxLosses,
          NoGate, NoDedup, ConsumeByArrival, ReexecuteOnRecovery, NoTombstone

Attempts == 1..MaxAttempts
Calls == Steps \X Attempts
Msgs == [t : {"offer", "result", "cancel"}, c : Calls]
Offer(c) == [t |-> "offer", c |-> c]
Result(c) == [t |-> "result", c |-> c]
CancelMsg(c) == [t |-> "cancel", c |-> c]

VARIABLES
  sessAlive, slotAlive,
  sess,        \* session domain, durable
  plan,        \* session memory: the attempt it drives for each step
  used,        \* history: attempts allocated so far (identities are fresh)
  call,        \* call domain, durable
  exec,        \* slot memory
  msgs,        \* messages in transit
  executions, consumptions, lateExec, cancelSeen,
  sessCrashes, slotCrashes, losses

vars == <<sessAlive, slotAlive, sess, plan, used, call, exec, msgs,
          executions, consumptions, lateExec, cancelSeen,
          sessCrashes, slotCrashes, losses>>

Init ==
  /\ sessAlive = TRUE /\ slotAlive = TRUE
  /\ sess = [c \in Calls |-> "none"]
  /\ plan = [k \in Steps |-> 0]
  /\ used = [k \in Steps |-> 0]
  /\ call = [c \in Calls |-> "none"]
  /\ exec = [c \in Calls |-> "none"]
  /\ msgs = {}
  /\ executions = [c \in Calls |-> 0]
  /\ consumptions = [c \in Calls |-> 0]
  /\ lateExec = [c \in Calls |-> FALSE]
  /\ cancelSeen = [c \in Calls |-> FALSE]
  /\ sessCrashes = 0 /\ slotCrashes = 0 /\ losses = 0

Recorded(k) == \E a \in Attempts : sess[<<k, a>>] # "none"

Session == <<sess, plan, used>>
Slot == <<call, exec>>
History == <<executions, consumptions, lateExec, cancelSeen>>
Counters == <<sessCrashes, slotCrashes, losses>>

-----------------------------------------------------------------------------
(* Session unit *)

Plan(k) ==
  /\ sessAlive /\ plan[k] = 0 /\ ~Recorded(k) /\ used[k] < MaxAttempts
  /\ plan' = [plan EXCEPT ![k] = used[k] + 1]
  /\ used' = [used EXCEPT ![k] = @ + 1]
  /\ UNCHANGED <<sessAlive, slotAlive, sess, Slot, msgs, History, Counters>>

Intend(k) ==
  LET c == <<k, plan[k]>> IN
  /\ sessAlive /\ plan[k] > 0 /\ sess[c] = "none"
  /\ sess' = [sess EXCEPT ![c] = "intended"]
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot, msgs, History, Counters>>

SendOffer(k) ==
  LET c == <<k, plan[k]>> IN
  /\ sessAlive /\ plan[k] > 0
  /\ sess[c] = "intended" \/ (NoGate /\ sess[c] = "none")
  /\ msgs' = msgs \cup {Offer(c)}
  /\ UNCHANGED <<sessAlive, slotAlive, Session, Slot, History, Counters>>

EndRun(c) ==
  /\ sessAlive /\ sess[c] = "intended"
  /\ sess' = [sess EXCEPT ![c] = "cancelled"]
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot, msgs, History, Counters>>

SendCancel(c) ==
  /\ sessAlive /\ sess[c] = "cancelled"
  /\ msgs' = msgs \cup {CancelMsg(c)}
  /\ UNCHANGED <<sessAlive, slotAlive, Session, Slot, History, Counters>>

Consume(c) ==
  /\ sessAlive /\ Result(c) \in msgs
  /\ msgs' = msgs \ {Result(c)}
  /\ IF sess[c] = "intended" \/ (ConsumeByArrival /\ sess[c] = "consumed")
       THEN /\ sess' = [sess EXCEPT ![c] = "consumed"]
            /\ consumptions' = [consumptions EXCEPT ![c] = @ + 1]
       ELSE UNCHANGED <<sess, consumptions>>
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot,
                 executions, lateExec, cancelSeen, Counters>>

SessCrash ==
  /\ sessAlive /\ sessCrashes < MaxSessCrashes
  /\ sessAlive' = FALSE
  /\ plan' = [k \in Steps |-> 0]
  /\ msgs' = {m \in msgs : m.t # "result"}
  /\ sessCrashes' = sessCrashes + 1
  /\ UNCHANGED <<slotAlive, sess, used, Slot, History, slotCrashes, losses>>

(* The next holder reads the session domain and resumes its open calls.    *)
SessRestart ==
  /\ ~sessAlive
  /\ sessAlive' = TRUE
  /\ plan' = [k \in Steps |->
               IF \E a \in Attempts : sess[<<k, a>>] = "intended"
                 THEN CHOOSE a \in Attempts : sess[<<k, a>>] = "intended"
                 ELSE 0]
  /\ UNCHANGED <<slotAlive, sess, used, Slot, msgs, History, Counters>>

-----------------------------------------------------------------------------
(* Execution slot *)

Accept(c) ==
  /\ slotAlive /\ Offer(c) \in msgs
  /\ IF call[c] = "none" \/ (NoDedup /\ call[c] \in {"done", "unknown"})
       THEN /\ call' = [call EXCEPT ![c] = "accepted"]
            /\ exec' = [exec EXCEPT ![c] = "ready"]
            /\ msgs' = msgs \ {Offer(c)}
       ELSE /\ msgs' = (msgs \ {Offer(c)}) \cup
                         (IF call[c] \in {"done", "unknown"} THEN {Result(c)} ELSE {})
            /\ UNCHANGED <<call, exec>>
  /\ UNCHANGED <<sessAlive, slotAlive, Session, History, Counters>>

Execute(c) ==
  /\ slotAlive /\ exec[c] = "ready"
  /\ exec' = [exec EXCEPT ![c] = "executed"]
  /\ executions' = [executions EXCEPT ![c] = @ + 1]
  /\ lateExec' = [lateExec EXCEPT ![c] = @ \/ cancelSeen[c]]
  /\ UNCHANGED <<sessAlive, slotAlive, Session, call, msgs,
                 consumptions, cancelSeen, Counters>>

Complete(c) ==
  /\ slotAlive /\ exec[c] = "executed"
  /\ call' = [call EXCEPT ![c] = "done"]
  /\ exec' = [exec EXCEPT ![c] = "none"]
  /\ msgs' = msgs \cup {Result(c)}
  /\ UNCHANGED <<sessAlive, slotAlive, Session, History, Counters>>

Redeliver(c) ==
  /\ slotAlive /\ call[c] \in {"done", "unknown"}
  /\ msgs' = msgs \cup {Result(c)}
  /\ UNCHANGED <<sessAlive, slotAlive, Session, Slot, History, Counters>>

HandleCancel(c) ==
  /\ slotAlive /\ CancelMsg(c) \in msgs
  /\ msgs' = msgs \ {CancelMsg(c)}
  /\ cancelSeen' = [cancelSeen EXCEPT ![c] = TRUE]
  /\ CASE call[c] = "accepted" ->
            /\ call' = [call EXCEPT ![c] = "cancelled"]
            /\ exec' = [exec EXCEPT ![c] = "none"]
       [] call[c] = "none" /\ ~NoTombstone ->
            /\ call' = [call EXCEPT ![c] = "cancelled"]
            /\ UNCHANGED exec
       [] OTHER -> UNCHANGED <<call, exec>>
  /\ UNCHANGED <<sessAlive, slotAlive, Session,
                 executions, consumptions, lateExec, Counters>>

SlotCrash ==
  /\ slotAlive /\ slotCrashes < MaxSlotCrashes
  /\ slotAlive' = FALSE
  /\ exec' = [c \in Calls |-> "none"]
  /\ msgs' = {m \in msgs : m.t = "result"}
  /\ slotCrashes' = slotCrashes + 1
  /\ UNCHANGED <<sessAlive, Session, call, History, sessCrashes, losses>>

(* The next holder of the slot closes what was accepted and not finished.  *)
SlotRestart ==
  /\ ~slotAlive
  /\ slotAlive' = TRUE
  /\ call' = [c \in Calls |->
               IF call[c] = "accepted" /\ ~ReexecuteOnRecovery
                 THEN "unknown" ELSE call[c]]
  /\ exec' = [c \in Calls |->
               IF call[c] = "accepted" /\ ReexecuteOnRecovery
                 THEN "ready" ELSE "none"]
  /\ UNCHANGED <<sessAlive, Session, msgs, History, Counters>>

LoseMsg(m) ==
  /\ m \in msgs /\ losses < MaxLosses
  /\ msgs' = msgs \ {m}
  /\ losses' = losses + 1
  /\ UNCHANGED <<sessAlive, slotAlive, Session, Slot, History,
                 sessCrashes, slotCrashes>>

Next ==
  \/ \E k \in Steps : Plan(k) \/ Intend(k) \/ SendOffer(k)
  \/ \E c \in Calls :
       \/ EndRun(c) \/ SendCancel(c) \/ Consume(c)
       \/ Accept(c) \/ Execute(c) \/ Complete(c) \/ Redeliver(c)
       \/ HandleCancel(c)
  \/ SessCrash \/ SessRestart \/ SlotCrash \/ SlotRestart
  \/ \E m \in msgs : LoseMsg(m)

Fairness ==
  /\ WF_vars(SessRestart) /\ WF_vars(SlotRestart)
  /\ \A k \in Steps : WF_vars(Intend(k)) /\ WF_vars(SendOffer(k))
  /\ \A c \in Calls :
       /\ WF_vars(SendCancel(c)) /\ WF_vars(Consume(c))
       /\ WF_vars(Accept(c)) /\ WF_vars(Execute(c)) /\ WF_vars(Complete(c))
       /\ WF_vars(Redeliver(c)) /\ WF_vars(HandleCancel(c))

Spec == Init /\ [][Next]_vars
LiveSpec == Spec /\ Fairness

-----------------------------------------------------------------------------
TypeOK ==
  /\ sessAlive \in BOOLEAN /\ slotAlive \in BOOLEAN
  /\ sess \in [Calls -> {"none", "intended", "cancelled", "consumed"}]
  /\ plan \in [Steps -> 0..MaxAttempts]
  /\ used \in [Steps -> 0..MaxAttempts]
  /\ call \in [Calls -> {"none", "accepted", "done", "unknown", "cancelled"}]
  /\ exec \in [Calls -> {"none", "ready", "executed"}]
  /\ msgs \subseteq Msgs
  /\ executions \in [Calls -> Nat] /\ consumptions \in [Calls -> Nat]
  /\ lateExec \in [Calls -> BOOLEAN] /\ cancelSeen \in [Calls -> BOOLEAN]

(* The call domain holds a call only if the session domain intended it.    *)
IntentBeforeAccept ==
  \A c \in Calls : call[c] \in {"accepted", "done", "unknown"} => sess[c] # "none"

(* A call runs only after its acceptance is durable.                       *)
AcceptBeforeEffect ==
  \A c \in Calls : exec[c] # "none" => call[c] = "accepted"

(* One identity, one execution; one step, one executed identity.           *)
ExecuteOnce == \A c \in Calls : executions[c] <= 1
StepOnce ==
  \A k \in Steps : Cardinality({a \in Attempts : executions[<<k, a>>] > 0}) <= 1

(* The session records each outcome once, and only a real outcome.         *)
ConsumedOnce == \A c \in Calls : consumptions[c] <= 1
ConsumeIsOutcome ==
  \A c \in Calls : sess[c] = "consumed" => call[c] \in {"done", "unknown"}

(* Nothing starts after the slot has seen the cancel.                      *)
NoLateExec == \A c \in Calls : ~lateExec[c]

(* Every intended call ends consumed or cancelled, and every cancelled     *)
(* call is closed in the call domain.                                      *)
IntendedResolves ==
  \A c \in Calls : sess[c] = "intended" ~> sess[c] \in {"consumed", "cancelled"}
CancelCloses ==
  \A c \in Calls :
    sess[c] = "cancelled" ~> (call[c] # "accepted" /\ exec[c] = "none" /\ call[c] # "none")

-----------------------------------------------------------------------------
(* Witnesses: each must be violated in the positive configurations.         *)
W_NoUnknown == \A c \in Calls : call[c] # "unknown"
W_NoConsumedUnknown == \A c \in Calls : ~(sess[c] = "consumed" /\ call[c] = "unknown")
W_NoTombstone == \A c \in Calls : ~(call[c] = "cancelled" /\ executions[c] = 0)
W_NoStopAfterRun == \A c \in Calls : ~(call[c] = "cancelled" /\ executions[c] = 1)
W_NoReofferedConsume ==
  \A c \in Calls : ~(sess[c] = "consumed" /\ sessCrashes > 0 /\ slotCrashes > 0)
=============================================================================
