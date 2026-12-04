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
(*                                                                         *)
(* A fan-out: the steps in Batch are the calls of one reply of the model,  *)
(* in flight at the same time. Their intents join one write set and are    *)
(* committed once; their results arrive in any order and some may be       *)
(* missing while others are done. The next request of the model takes the  *)
(* results by the position of the call, not by arrival. A holder that      *)
(* takes the session over resumes the open calls and leaves the done ones. *)
(*                                                                         *)
(*   SplitIntents         each call of the batch commits its intent alone  *)
(*   FeedByArrival        the next request takes the results as they came  *)
(*   ReplanDoneOnRecovery a new holder does a done call of an open batch   *)
(*                        again under a new identity                       *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS Steps, MaxAttempts, MaxSessCrashes, MaxSlotCrashes, MaxLosses,
          NoGate, NoDedup, ConsumeByArrival, ReexecuteOnRecovery, NoTombstone,
          Batch, SplitIntents, FeedByArrival, ReplanDoneOnRecovery

ASSUME Batch \subseteq Steps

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
  sessCrashes, slotCrashes, losses,
  fed,          \* session domain: the results of the batch as the next request takes them
  arrival,      \* history: the steps of the batch in the order their results were recorded
  batchIntents, \* history: commits that recorded an intent of the batch
  partialCrash  \* history: the session crashed with one call of the batch done and one open

vars == <<sessAlive, slotAlive, sess, plan, used, call, exec, msgs,
          executions, consumptions, lateExec, cancelSeen,
          sessCrashes, slotCrashes, losses,
          fed, arrival, batchIntents, partialCrash>>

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
  /\ fed = << >> /\ arrival = << >> /\ batchIntents = 0 /\ partialCrash = FALSE

Recorded(k) == \E a \in Attempts : sess[<<k, a>>] # "none"

Session == <<sess, plan, used>>
Slot == <<call, exec>>
History == <<executions, consumptions, lateExec, cancelSeen>>
Fanout == <<fed, arrival, batchIntents, partialCrash>>
Counters == <<sessCrashes, slotCrashes, losses, Fanout>>

StateOf(k) ==
  IF \E a \in Attempts : sess[<<k, a>>] = "intended" THEN "open"
  ELSE IF \E a \in Attempts : sess[<<k, a>>] = "consumed" THEN "done"
  ELSE IF \E a \in Attempts : sess[<<k, a>>] = "cancelled" THEN "cancelled"
  ELSE "none"
BatchOpen == \E k \in Batch : StateOf(k) = "open"
BatchDone == {k \in Batch : StateOf(k) = "done"}
ByPosition(S) ==
  IF S = {} THEN << >>
  ELSE CHOOSE s \in [1..Cardinality(S) -> S] :
         \A i, j \in 1..Cardinality(S) : i < j => s[i] < s[j]

-----------------------------------------------------------------------------
(* Session unit *)

Plan(k) ==
  /\ sessAlive /\ plan[k] = 0 /\ used[k] < MaxAttempts
  /\ \/ ~Recorded(k)
     \/ /\ ReplanDoneOnRecovery /\ sessCrashes > 0
        /\ k \in Batch /\ StateOf(k) = "done" /\ BatchOpen
  /\ plan' = [plan EXCEPT ![k] = used[k] + 1]
  /\ used' = [used EXCEPT ![k] = @ + 1]
  /\ UNCHANGED <<sessAlive, slotAlive, sess, Slot, msgs, History, Counters>>

Intend(k) ==
  LET c == <<k, plan[k]>> IN
  /\ sessAlive /\ plan[k] > 0 /\ sess[c] = "none"
  /\ k \notin Batch \/ SplitIntents \/ ReplanDoneOnRecovery
  /\ sess' = [sess EXCEPT ![c] = "intended"]
  /\ batchIntents' = IF k \in Batch THEN batchIntents + 1 ELSE batchIntents
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot, msgs, History,
                 sessCrashes, slotCrashes, losses, fed, arrival, partialCrash>>

(* The intents of the batch join one write set: one commit for all of them. *)
IntendBatch ==
  /\ sessAlive /\ Batch # {}
  /\ \A k \in Batch : plan[k] > 0 /\ sess[<<k, plan[k]>>] = "none" /\ ~Recorded(k)
  /\ sess' = [c \in Calls |->
               IF c[1] \in Batch /\ c[2] = plan[c[1]] THEN "intended" ELSE sess[c]]
  /\ batchIntents' = batchIntents + 1
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot, msgs, History,
                 sessCrashes, slotCrashes, losses, fed, arrival, partialCrash>>

(* The run is cancelled: every open call of the batch is cancelled in one commit. *)
EndBatch ==
  /\ sessAlive /\ BatchOpen
  /\ sess' = [c \in Calls |->
               IF c[1] \in Batch /\ sess[c] = "intended" THEN "cancelled" ELSE sess[c]]
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot, msgs, History, Counters>>

(* The next request of the model takes the results of the batch once none is open. *)
Feed ==
  /\ sessAlive /\ Batch # {} /\ fed = << >>
  /\ \A k \in Batch : StateOf(k) \in {"done", "cancelled"}
  /\ BatchDone # {}
  /\ fed' = IF FeedByArrival THEN arrival ELSE ByPosition(BatchDone)
  /\ UNCHANGED <<sessAlive, slotAlive, Session, Slot, msgs, History,
                 sessCrashes, slotCrashes, losses, arrival, batchIntents, partialCrash>>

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
            /\ arrival' = IF c[1] \in Batch /\ sess[c] = "intended"
                             THEN Append(arrival, c[1]) ELSE arrival
       ELSE UNCHANGED <<sess, consumptions, arrival>>
  /\ UNCHANGED <<sessAlive, slotAlive, plan, used, Slot,
                 executions, lateExec, cancelSeen,
                 sessCrashes, slotCrashes, losses, fed, batchIntents, partialCrash>>

SessCrash ==
  /\ sessAlive /\ sessCrashes < MaxSessCrashes
  /\ sessAlive' = FALSE
  /\ plan' = [k \in Steps |-> 0]
  /\ msgs' = {m \in msgs : m.t # "result"}
  /\ sessCrashes' = sessCrashes + 1
  /\ partialCrash' = (partialCrash \/ (BatchOpen /\ BatchDone # {}))
  /\ UNCHANGED <<slotAlive, sess, used, Slot, History, slotCrashes, losses,
                 fed, arrival, batchIntents>>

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
  /\ UNCHANGED <<sessAlive, Session, call, History, sessCrashes, losses, Fanout>>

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
                 sessCrashes, slotCrashes, Fanout>>

Next ==
  \/ \E k \in Steps : Plan(k) \/ Intend(k) \/ SendOffer(k)
  \/ \E c \in Calls :
       \/ EndRun(c) \/ SendCancel(c) \/ Consume(c)
       \/ Accept(c) \/ Execute(c) \/ Complete(c) \/ Redeliver(c)
       \/ HandleCancel(c)
  \/ IntendBatch \/ EndBatch \/ Feed
  \/ SessCrash \/ SessRestart \/ SlotCrash \/ SlotRestart
  \/ \E m \in msgs : LoseMsg(m)

Fairness ==
  /\ WF_vars(SessRestart) /\ WF_vars(SlotRestart)
  /\ WF_vars(IntendBatch) /\ WF_vars(Feed)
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
  /\ fed \in Seq(Steps) /\ arrival \in Seq(Steps)
  /\ batchIntents \in Nat /\ partialCrash \in BOOLEAN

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

(* The intents of a batch are one commit.                                  *)
OneIntentCommit == batchIntents <= 1

(* The next request takes the results by the position of the call, each once. *)
FedByPosition ==
  \A i, j \in 1..Len(fed) : i < j => fed[i] < fed[j]

(* Once every call of the batch is recorded, the batch is fed or its run is cancelled. *)
BatchResolves ==
  (\A k \in Batch : Recorded(k)) ~>
    (fed # << >> \/ \A k \in Batch : StateOf(k) = "cancelled")

-----------------------------------------------------------------------------
(* Witnesses: each must be violated in the positive configurations.         *)
W_NoUnknown == \A c \in Calls : call[c] # "unknown"
W_NoConsumedUnknown == \A c \in Calls : ~(sess[c] = "consumed" /\ call[c] = "unknown")
W_NoTombstone == \A c \in Calls : ~(call[c] = "cancelled" /\ executions[c] = 0)
W_NoStopAfterRun == \A c \in Calls : ~(call[c] = "cancelled" /\ executions[c] = 1)
W_NoFedOutOfArrival ==
  ~(fed # << >> /\ \E i, j \in 1..Len(arrival) : i < j /\ arrival[i] > arrival[j])
W_NoFedAfterPartialCrash == ~(fed # << >> /\ partialCrash)
W_NoFedWithCancelled ==
  ~(fed # << >> /\ \E k \in Batch : StateOf(k) = "cancelled")
W_NoReofferedConsume ==
  \A c \in Calls : ~(sess[c] = "consumed" /\ sessCrashes > 0 /\ slotCrashes > 0)
=============================================================================
