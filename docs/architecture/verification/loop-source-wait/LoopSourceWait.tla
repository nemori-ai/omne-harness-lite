---------------------------- MODULE LoopSourceWait ----------------------------
(***************************************************************************)
(* The final outcome of a call a loop made reaches one consumer: the node  *)
(* that waits on it, or, for a call issued without waiting, custody, then  *)
(* an input in arrival order, then the take that takes it. A take that     *)
(* waits on a named source is woken only by an input of that source and    *)
(* still takes the head of the queue. The coordinator answers that the     *)
(* source cannot arrive only when no call of it can still bring an outcome.*)
(*                                                                         *)
(* Negative flags:                                                         *)
(*   FeedBoth          a waited call is fed to its node and kept as well   *)
(*   EagerUnreachable  "cannot arrive" ignores outcomes on their way       *)
(*   DropKept          a kept outcome may vanish                           *)
(***************************************************************************)
EXTENDS Naturals, Sequences

CONSTANTS Calls, Sources, SourceOf, FeedBoth, EagerUnreachable, DropKept

VARIABLES
  mode,     \* how the call was issued: "none" before, then "awaited" or "nowait"
  state,    \* "idle", "running", "settled", or "closed" (will never be issued)
  at,       \* where its outcome is: "none", "node", "custody", "queue", "taken", "lost"
  fed,      \* how many times its outcome reached a node
  queue,    \* the inputs in arrival order
  waiting,  \* the source the take waits on, or "none"
  falsely   \* the sources answered "cannot arrive" while an outcome of them was on its way

vars == <<mode, state, at, fed, queue, waiting, falsely>>

TypeOK ==
  /\ mode \in [Calls -> {"none", "awaited", "nowait"}]
  /\ state \in [Calls -> {"idle", "running", "settled", "closed"}]
  /\ at \in [Calls -> {"none", "node", "custody", "queue", "taken", "lost"}]
  /\ fed \in [Calls -> 0..3]
  /\ waiting \in Sources \cup {"none"}
  /\ falsely \subseteq Sources

OnTheWay(c) == state[c] = "running" \/ at[c] \in {"custody", "queue"}

Init ==
  /\ mode = [c \in Calls |-> "none"]
  /\ state = [c \in Calls |-> "idle"]
  /\ at = [c \in Calls |-> "none"]
  /\ fed = [c \in Calls |-> 0]
  /\ queue = << >>
  /\ waiting = "none"
  /\ falsely = {}

Issue(c, m) ==
  /\ state[c] = "idle"
  /\ mode' = [mode EXCEPT ![c] = m]
  /\ state' = [state EXCEPT ![c] = "running"]
  /\ UNCHANGED <<at, fed, queue, waiting, falsely>>

Close(c) ==
  /\ state[c] = "idle"
  /\ state' = [state EXCEPT ![c] = "closed"]
  /\ UNCHANGED <<mode, at, fed, queue, waiting, falsely>>

\* The outcome is there: a waited call feeds its node; any other goes into custody.
Settle(c) ==
  /\ state[c] = "running"
  /\ state' = [state EXCEPT ![c] = "settled"]
  /\ IF mode[c] = "awaited"
       THEN /\ fed' = [fed EXCEPT ![c] = @ + 1]
            /\ at' = [at EXCEPT ![c] = IF FeedBoth THEN "custody" ELSE "node"]
       ELSE /\ at' = [at EXCEPT ![c] = "custody"]
            /\ UNCHANGED fed
  /\ UNCHANGED <<mode, queue, waiting, falsely>>

\* The coordinator accepts a kept outcome as an input.
Accept(c) ==
  /\ at[c] = "custody"
  /\ at' = [at EXCEPT ![c] = "queue"]
  /\ queue' = Append(queue, c)
  /\ UNCHANGED <<mode, state, fed, waiting, falsely>>

Drop(c) ==
  /\ DropKept
  /\ at[c] = "custody"
  /\ at' = [at EXCEPT ![c] = "lost"]
  /\ UNCHANGED <<mode, state, fed, queue, waiting, falsely>>

Wait(s) ==
  /\ waiting = "none"
  /\ waiting' = s
  /\ UNCHANGED <<mode, state, at, fed, queue, falsely>>

\* A take answers with the head of the queue; one waiting on a source only once an input of it is queued.
Take ==
  /\ Len(queue) > 0
  /\ \/ waiting = "none"
     \/ \E i \in 1..Len(queue) : SourceOf[queue[i]] = waiting
  /\ LET c == Head(queue) IN
       /\ at' = [at EXCEPT ![c] = "taken"]
       /\ fed' = [fed EXCEPT ![c] = @ + 1]
  /\ queue' = Tail(queue)
  /\ waiting' = "none"
  /\ UNCHANGED <<mode, state, falsely>>

\* The coordinator answers that the source cannot arrive: only when every call of it is closed or consumed.
Unreachable ==
  /\ waiting # "none"
  /\ \/ EagerUnreachable
     \/ \A c \in Calls : SourceOf[c] = waiting => (state[c] = "closed" \/ at[c] \in {"node", "taken"})
  /\ falsely' = IF \E c \in Calls : SourceOf[c] = waiting /\ OnTheWay(c)
                  THEN falsely \cup {waiting} ELSE falsely
  /\ waiting' = "none"
  /\ UNCHANGED <<mode, state, at, fed, queue>>

Next ==
  \/ \E c \in Calls : \E m \in {"awaited", "nowait"} : Issue(c, m)
  \/ \E c \in Calls : Close(c) \/ Settle(c) \/ Accept(c) \/ Drop(c)
  \/ \E s \in Sources : Wait(s)
  \/ Take
  \/ Unreachable

Spec == Init /\ [][Next]_vars

\* AG-60: the outcome of one call reaches a node at most once.
AtMostOnce == \A c \in Calls : fed[c] <= 1

\* SE-46: "cannot arrive" is never said while an outcome of that source is on its way.
NoFalseUnreachable == falsely = {}

\* AG-60, second half: kept, an outcome becomes at most one input; none vanishes on the way.
KeptNotLost == \A c \in Calls : state[c] = "settled" => at[c] # "lost"
=============================================================================
