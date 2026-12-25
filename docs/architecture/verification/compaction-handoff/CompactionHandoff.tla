-------------------------- MODULE CompactionHandoff --------------------------
(* One line of work across durable transaction domains: a session hands its work off to a successor,
   which may hand off again before the first handoff has settled.

   Session 1 is the origin; the others are created by a handoff. Each session lives in its own
   transaction domain, so every action below is one durable commit of one session, or one answer
   a sender hears. What a driver or a sender keeps in memory is only `at` and, for a forward, `told`;
   Lose takes it away, which is a crash of that process or an answer that never came.

   An input is known by a token <<input, via>>: via = 0 under the identity its sender derives for the
   session it addresses, via = s under the identity the handoff task of session s derives. The same input
   under two identities is two inputs to the session that takes them.

   Rules under test; a bad-*.cfg names in Off the rules it drops and must fail with exit 12:
     - "guard-open-work": only a main or handoff session with no open work hands off.
     - "derive-successor": the successor is named by the handoff commit, never minted afresh on a retry.
     - "one-handoff": a session that handed off does not hand off again.
     - "forward-pending": the captured inputs are sent on under identities derived from the task.
     - "forward-at-end": when the Run that handed off ends, every input still pending there is captured,
       the ones it was handed and the ones accepted after the handoff commit alike.
     - "settle-after-read": the task settles only once the successor is there and took every captured input.
     - "settle-after-run": the task settles only after the Run that handed off has ended.
     - "answer-continued": a session that handed off takes no input of a system sender; it answers with
       its successor.
     - "forward-along-line": it answers a forward so too, also the forward of a person's words.
     - "recall-first": an input a session knows already is recalled before anything else is judged.
     - "continued-before-archived": a session that handed off answers with its successor, archived or not.
     - "from-the-address": a sender begins every attempt at the session it was told to address.
     - "wait-for-successor": a successor that is not created yet leaves the sender its debt. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Systems,    \* inputs a system sender addresses to the origin
          Persons,    \* inputs a person says in the origin
          Sessions,   \* 1..n: the line can hold n - 1 handoffs
          MaxLosses,
          Off

Rules == {"guard-open-work", "derive-successor", "one-handoff", "forward-pending", "forward-at-end",
          "settle-after-read", "settle-after-run", "answer-continued", "forward-along-line",
          "recall-first", "continued-before-archived", "from-the-address", "wait-for-successor"}
ASSUME /\ Off \subseteq Rules /\ Systems \cap Persons = {}
       /\ Sessions = 1..Cardinality(Sessions) /\ 1 \in Sessions /\ MaxLosses \in Nat

Holds(rule) == rule \notin Off
Inputs == Systems \cup Persons
Vias == {0} \cup Sessions
Tokens == Inputs \X Vias

VARIABLES barred,    \* BOOLEAN: the origin is a child session, or holds an unclosed background call or a barrier
          archived,  \* BOOLEAN: the origin is archived
          created,   \* SUBSET Sessions: the origin, and the successors created with the baton that wakes them
          succ,      \* [Sessions -> Vias]: the successor its handoff commit named; 0 before it
          run,       \* [Sessions -> "idle" | "running" | "leaving"]: leaving once it handed off
          task,      \* [Sessions -> "none" | "open" | "settled"]
          pending,   \* [Sessions -> SUBSET Tokens]: accepted and not yet taken
          handed,    \* [Sessions -> SUBSET Tokens]: of those, the ones handed to the Run
          taken,     \* [Sessions -> SUBSET Tokens]: taken by a Run of the session
          captured,  \* [Sessions -> SUBSET Tokens]: left the session with its handoff
          at,        \* [Tokens -> Vias]: the session an attempt has come to; 0: it begins again
          told,      \* tokens whose sender heard an end
          refused,   \* inputs whose sender was told that nobody takes them
          behind,    \* inputs that still waited in a session when its handed-off Run ended
          losses

vars == <<barred, archived, created, succ, run, task, pending, handed, taken, captured,
          at, told, refused, behind, losses>>
sending == <<at, told, refused, losses>>

HandedOff(s) == succ[s] # 0
Known(s) == pending[s] \cup taken[s] \cup captured[s]
Spoken(t) == t[1] \in Persons /\ t[2] = 0

Unnamed == Sessions \ (created \cup {succ[s] : s \in Sessions})
Fresh == CHOOSE s \in Unnamed : \A other \in Unnamed : s <= other

Init == /\ barred \in BOOLEAN
        /\ archived = FALSE
        /\ created = {1}
        /\ succ = [s \in Sessions |-> 0]
        /\ run = [s \in Sessions |-> IF s = 1 THEN "running" ELSE "idle"]
        /\ task = [s \in Sessions |-> "none"]
        /\ pending = [s \in Sessions |-> {}]
        /\ handed = [s \in Sessions |-> {}]
        /\ taken = [s \in Sessions |-> {}]
        /\ captured = [s \in Sessions |-> {}]
        /\ at = [t \in Tokens |-> 0]
        /\ told = {}
        /\ refused = {}
        /\ behind = {}
        /\ losses = 0

-----------------------------------------------------------------------------
(* A session and its Runs. *)

(* A person speaks in the origin itself, before the handoff, while its Run is leaving, or after it. *)
Speak(i) ==
  /\ ~archived /\ <<i, 0>> \notin Known(1)
  /\ pending' = [pending EXCEPT ![1] = @ \cup {<<i, 0>>}]
  /\ UNCHANGED <<barred, behind, archived, created, succ, run, task, handed, taken, captured, sending>>

StartRun(s) ==
  /\ s \in created /\ run[s] = "idle" /\ pending[s] # {}
  /\ run' = [run EXCEPT ![s] = "running"]
  /\ UNCHANGED <<barred, behind, archived, created, succ, task, pending, handed, taken, captured, sending>>

HandOver(s, t) ==
  /\ run[s] # "idle" /\ t \in pending[s] \ handed[s]
  /\ handed' = [handed EXCEPT ![s] = @ \cup {t}]
  /\ UNCHANGED <<barred, behind, archived, created, succ, run, task, pending, taken, captured, sending>>

Take(s, t) ==
  /\ run[s] # "idle" /\ t \in handed[s]
  /\ handed' = [handed EXCEPT ![s] = @ \ {t}]
  /\ pending' = [pending EXCEPT ![s] = @ \ {t}]
  /\ taken' = [taken EXCEPT ![s] = @ \cup {t}]
  /\ UNCHANGED <<barred, behind, archived, created, succ, run, task, captured, sending>>

(* An ordinary end: not while an input waits. *)
Complete(s) ==
  /\ run[s] = "running" /\ pending[s] = {}
  /\ run' = [run EXCEPT ![s] = "idle"]
  /\ UNCHANGED <<barred, behind, archived, created, succ, task, pending, handed, taken, captured, sending>>

(* The compaction advised a handoff: one commit names the successor, opens the task and lets go of
   the inputs its Run was not handed. *)
HandOff(s) ==
  /\ run[s] = "running" /\ Unnamed # {}
  /\ (s = 1 /\ Holds("guard-open-work")) => ~barred
  /\ Holds("one-handoff") => ~HandedOff(s)
  /\ succ' = [succ EXCEPT ![s] = Fresh]
  /\ run' = [run EXCEPT ![s] = "leaving"]
  /\ task' = [task EXCEPT ![s] = "open"]
  /\ captured' = [captured EXCEPT ![s] = @ \cup (pending[s] \ handed[s])]
  /\ pending' = [pending EXCEPT ![s] = handed[s]]
  /\ UNCHANGED <<barred, behind, archived, created, handed, taken, sending>>

(* The Run that handed off ends; nobody is asked whether its work is done. *)
EndHandedOffRun(s) ==
  /\ run[s] = "leaving"
  /\ run' = [run EXCEPT ![s] = "idle"]
  /\ handed' = [handed EXCEPT ![s] = {}]
  /\ IF Holds("forward-at-end")
       THEN /\ captured' = [captured EXCEPT ![s] = @ \cup pending[s]]
            /\ pending' = [pending EXCEPT ![s] = {}]
       ELSE UNCHANGED <<captured, pending>>
  /\ behind' = behind \cup {t[1] : t \in pending'[s]}
  /\ UNCHANGED <<barred, archived, created, succ, task, taken, sending>>

Archive ==
  /\ ~archived /\ run[1] = "idle" /\ pending[1] = {}
  /\ archived' = TRUE
  /\ UNCHANGED <<barred, behind, created, succ, run, task, pending, handed, taken, captured, sending>>

-----------------------------------------------------------------------------
(* Senders: a system sender with an input for the origin, and the task of a session that forwards. *)

Due(t) ==
  /\ t \notin told
  /\ IF t[2] = 0
       THEN t[1] \in Systems
       ELSE /\ Holds("forward-pending") /\ task[t[2]] = "open"
            /\ \E held \in captured[t[2]] : held[1] = t[1]

Head == CHOOSE s \in Sessions : ~HandedOff(s) /\ (s = 1 \/ \E o \in Sessions : succ[o] = s)
Start(t) == IF t[2] # 0 THEN succ[t[2]] ELSE IF Holds("from-the-address") THEN 1 ELSE Head
Place(t) == IF at[t] = 0 THEN Start(t) ELSE at[t]

(* What session s answers to token t. *)
Answer(s, t) ==
  LET recalled == t \in Known(s)
      shut == s = 1 /\ archived
      continues == /\ HandedOff(s)
                   /\ Holds(IF t[2] = 0 THEN "answer-continued" ELSE "forward-along-line")
  IN CASE s \notin created -> IF Holds("wait-for-successor") THEN "ahead" ELSE "refused"
       [] s \in created /\ recalled /\ (Holds("recall-first") \/ ~continues) -> "known"
       [] s \in created /\ (~recalled \/ ~Holds("recall-first")) /\ continues
            /\ (~shut \/ Holds("continued-before-archived")) -> "continued"
       [] s \in created /\ ~recalled /\ shut
            /\ (~continues \/ ~Holds("continued-before-archived")) -> "refused"
       [] OTHER -> "taken"

(* One hop. A token just taken is not told yet: its sender may lose the answer and begin again. Ahead changes
   nothing: the sender asks again, from there or, after Lose, from the start. *)
Deliver(t) ==
  /\ Due(t)
  /\ LET s == Place(t)
         answer == Answer(s, t)
     IN /\ at' = [at EXCEPT ![t] = CASE answer = "continued" -> succ[s]
                                     [] answer \in {"taken", "ahead"} -> s
                                     [] OTHER -> 0]
        /\ told' = IF answer \in {"known", "refused"} THEN told \cup {t} ELSE told
        /\ refused' = IF answer = "refused" THEN refused \cup {t[1]} ELSE refused
        /\ pending' = IF answer = "taken" THEN [pending EXCEPT ![s] = @ \cup {t}] ELSE pending
  /\ UNCHANGED <<barred, behind, archived, created, succ, run, task, handed, taken, captured, losses>>

Lose(t) ==
  /\ losses < MaxLosses
  /\ at[t] # 0 \/ (t[2] # 0 /\ t \in told /\ task[t[2]] = "open")
  /\ at' = [at EXCEPT ![t] = 0]
  /\ told' = told \ {t}
  /\ losses' = losses + 1
  /\ UNCHANGED <<barred, behind, archived, created, succ, run, task, pending, handed, taken, captured, refused>>

(* The baton comes with the creation and wakes the first Run. *)
CreateSuccessor(s) ==
  /\ task[s] = "open"
  /\ \E new \in Sessions \ created :
       /\ Holds("derive-successor") => new = succ[s]
       /\ created' = created \cup {new}
       /\ run' = [run EXCEPT ![new] = "running"]
  /\ UNCHANGED <<barred, behind, archived, succ, task, pending, handed, taken, captured, sending>>

Settle(s) ==
  /\ task[s] = "open"
  /\ Holds("settle-after-read") =>
       /\ succ[s] \in created
       /\ \A t \in captured[s] : <<t[1], s>> \in told
  /\ Holds("settle-after-run") => run[s] # "leaving"
  /\ task' = [task EXCEPT ![s] = "settled"]
  /\ UNCHANGED <<barred, behind, archived, created, succ, run, pending, handed, taken, captured, sending>>

Next ==
  \/ \E i \in Persons : Speak(i)
  \/ Archive
  \/ \E s \in Sessions :
       \/ StartRun(s) \/ Complete(s) \/ HandOff(s) \/ EndHandedOffRun(s)
       \/ CreateSuccessor(s) \/ Settle(s)
       \/ \E t \in Tokens : HandOver(s, t) \/ Take(s, t)
  \/ \E t \in Tokens : Deliver(t) \/ Lose(t)

Spec == Init /\ [][Next]_vars

(* What some process must do. None of these steps can happen without end, so one fairness serves them all;
   nothing makes a person speak or archive, a Run hand off, or an answer get lost. *)
Progress ==
  \/ \E s \in Sessions :
       \/ StartRun(s) \/ EndHandedOffRun(s) \/ CreateSuccessor(s) \/ Settle(s)
       \/ \E t \in Tokens : HandOver(s, t) \/ Take(s, t)
  \/ \E t \in Tokens : Deliver(t)

FairSpec == Spec /\ WF_vars(Progress)

-----------------------------------------------------------------------------
TypeOK ==
  /\ barred \in BOOLEAN /\ archived \in BOOLEAN
  /\ created \subseteq Sessions /\ succ \in [Sessions -> Vias]
  /\ run \in [Sessions -> {"idle", "running", "leaving"}]
  /\ task \in [Sessions -> {"none", "open", "settled"}]
  /\ \A s \in Sessions : /\ handed[s] \subseteq pending[s]
                         /\ Known(s) \subseteq Tokens
                         /\ pending[s] \cap (taken[s] \cup captured[s]) = {}
  /\ at \in [Tokens -> Vias] /\ told \subseteq Tokens /\ refused \subseteq Inputs /\ behind \subseteq Inputs
  /\ losses \in 0..MaxLosses

NoHandoffWithOpenWork == barred => ~HandedOff(1)

(* The one session of a line that goes on with its work; none for a while, between the two commits. *)
OneHeadPerLine == Cardinality({s \in created : ~HandedOff(s)}) <= 1

(* An input waits or was taken in one session, under one identity. *)
EachInputInOneSession ==
  \A i \in Inputs :
    Cardinality({<<s, t>> \in Sessions \X Tokens : t[1] = i /\ t \in pending[s] \cup taken[s]}) <= 1

NoDroppedPendingInputs ==
  \A s \in Sessions : task[s] = "settled" =>
    /\ succ[s] \in created
    /\ \A t \in captured[s] : \E other \in Sessions : <<t[1], s>> \in Known(other)

(* What waits in a session whose handed-off Run has ended opens its next Run: only a person speaking there. *)
OnlyPersonsWakeAfterHandoff ==
  \A s \in Sessions : (HandedOff(s) /\ run[s] # "leaving") => \A t \in pending[s] : Spoken(t)

NothingRefusedOnTheLine == refused # {} => ~HandedOff(1)

NoInputLeftBehind == behind = {}

Processed(i) == \E s \in Sessions, t \in Tokens : t[1] = i /\ t \in taken[s]
HandoffDone(s) == task[s] = "settled" /\ run[s] # "leaving"

(* When no process has a step to take, every handoff is done and every input was processed or refused. *)
DoneWhenStill ==
  ~ENABLED <<Progress>>_vars =>
    /\ \A s \in Sessions : HandedOff(s) => HandoffDone(s)
    /\ \A i \in Systems : Processed(i) \/ i \in refused
    /\ \A i \in Persons : <<i, 0>> \in Known(1) => Processed(i)

EventuallyHandedOff == \A s \in Sessions : HandedOff(s) ~> HandoffDone(s)

EventuallyProcessed ==
  /\ \A i \in Systems : <>(Processed(i) \/ i \in refused)
  /\ \A i \in Persons : (<<i, 0>> \in Known(1)) ~> Processed(i)
==============================================================================
