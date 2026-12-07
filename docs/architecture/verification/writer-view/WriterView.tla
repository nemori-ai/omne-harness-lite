----------------------------- MODULE WriterView -----------------------------
(* A view of one stored fact, kept by the only process that writes the fact.

   The fact lives in a store. The process is the fact's single writer: every commit that can
   change it is sent by this process. The process keeps a view of the fact so that a read need
   not ask the store. The view is not a source of truth: a restart loses it.

   The store applies a commit some time after it was sent. The process learns the outcome
   later: applied, not applied, or unknown. An unknown commit may still be applied afterwards.
   A read that misses the view asks the store; the store answers with the fact as it is at one
   moment, and the answer reaches the process later.

   The rule under test:
     - a read answers from the view only while no commit is in flight and no outcome is unknown;
     - learning an outcome starts a new epoch;
     - an answer of the store is put into the view only when the epoch is the one the read
       started in, no commit is in flight and no outcome is unknown;
     - with Fold, an applied commit that follows the held value by one puts its own value into
       the view; any other applied commit empties the view; without Fold every applied commit
       empties it;
     - with Carried, the answer to an applied commit carries the fact as the store holds it
       right after applying it; the process puts that into the view when no other commit was
       sent while this one was on its way, none is on its way now and no outcome is unknown;
     - an unknown outcome puts the view in doubt until the process restarts.

   Bugs names one defect at a time; each bad-*.cfg must end in a violation. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Commits, Readers, MaxRestarts, Fold, Carried, Bugs

Bug(b) == b \in Bugs
None == "none"
Empty == Cardinality(Commits) + 1   \* the view holds nothing: a number no version reaches

VARIABLES
  stored,    \* the fact in the store: a version that every applied commit raises by one
  cstate,    \* per commit: idle | sent | applied | dropped | done
             \*   sent: on its way; applied / dropped: the store decided, the process does not know yet
  known,     \* per commit: none | ok | fail | unknown: what the process was told
  result,    \* per commit: the version the store held right after applying it (0 if not applied)
  held,      \* the value in the view, or Empty
  inFlight,  \* commits sent whose outcome the process has not been told
  doubt,     \* an outcome was unknown since the last restart
  epoch,
  rstate,    \* per reader: idle | asked | answered
  started,   \* per reader: the epoch its read began in
  seen,      \* per reader: what the store answered
  hits,      \* reads answered from the view (a witness that the view is used at all)
  restarts,
  crowded    \* a commit was sent while another was on its way, and some are still on their way

vars == <<stored, cstate, known, result, held, inFlight, doubt, epoch, rstate, started, seen, hits, restarts, crowded>>

Versions == 0..Cardinality(Commits)

TypeOK ==
  /\ stored \in Versions
  /\ cstate \in [Commits -> {"idle", "sent", "applied", "dropped", "done"}]
  /\ known \in [Commits -> {None, "ok", "fail", "unknown"}]
  /\ result \in [Commits -> Versions]
  /\ held \in Versions \cup {Empty}
  /\ inFlight \in 0..Cardinality(Commits)
  /\ doubt \in BOOLEAN
  /\ epoch \in Nat
  /\ rstate \in [Readers -> {"idle", "asked", "answered"}]
  /\ started \in [Readers -> Nat]
  /\ seen \in [Readers -> Versions]
  /\ hits \in Nat
  /\ restarts \in 0..MaxRestarts
  /\ crowded \in BOOLEAN

Init ==
  /\ stored = 0
  /\ cstate = [c \in Commits |-> "idle"]
  /\ known = [c \in Commits |-> None]
  /\ result = [c \in Commits |-> 0]
  /\ held = Empty
  /\ inFlight = 0
  /\ doubt = FALSE
  /\ epoch = 0
  /\ rstate = [r \in Readers |-> "idle"]
  /\ started = [r \in Readers |-> 0]
  /\ seen = [r \in Readers |-> 0]
  /\ hits = 0
  /\ restarts = 0
  /\ crowded = FALSE

Usable == held # Empty /\ inFlight = 0 /\ ~doubt

(* The process sends a commit. *)
Send(c) ==
  /\ cstate[c] = "idle"
  /\ cstate' = [cstate EXCEPT ![c] = "sent"]
  /\ inFlight' = inFlight + 1
  /\ crowded' = (crowded \/ inFlight > 0)
  /\ UNCHANGED <<stored, known, result, held, doubt, epoch, rstate, started, seen, hits, restarts>>

(* The store applies it, or decides not to. *)
Apply(c) ==
  /\ cstate[c] = "sent"
  /\ stored' = stored + 1
  /\ result' = [result EXCEPT ![c] = stored + 1]
  /\ cstate' = [cstate EXCEPT ![c] = "applied"]
  /\ UNCHANGED <<known, held, inFlight, doubt, epoch, rstate, started, seen, hits, restarts, crowded>>

Drop(c) ==
  /\ cstate[c] = "sent"
  /\ cstate' = [cstate EXCEPT ![c] = "dropped"]
  /\ UNCHANGED <<stored, known, result, held, inFlight, doubt, epoch, rstate, started, seen, hits, restarts, crowded>>

(* The process is told the commit was applied. *)
ToldOk(c) ==
  /\ cstate[c] = "applied" /\ known[c] = None
  /\ known' = [known EXCEPT ![c] = "ok"]
  /\ cstate' = [cstate EXCEPT ![c] = "done"]
  /\ inFlight' = inFlight - 1
  /\ epoch' = IF Bug("no-epoch-at-outcome") THEN epoch ELSE epoch + 1
  /\ held' = IF Carried
               THEN IF (~crowded \/ Bug("carried-crowded")) /\ inFlight = 1 /\ ~doubt
                      THEN result[c] ELSE Empty
               ELSE IF Fold /\ held # Empty /\ (result[c] = held + 1 \/ Bug("fold-any"))
               THEN result[c]
               ELSE IF Bug("keep-after-ok") THEN held ELSE Empty
  /\ crowded' = (crowded /\ inFlight > 1)
  /\ UNCHANGED <<stored, result, doubt, rstate, started, seen, hits, restarts>>

(* The process is told the commit was not applied. *)
ToldFail(c) ==
  /\ cstate[c] = "dropped" /\ known[c] = None
  /\ known' = [known EXCEPT ![c] = "fail"]
  /\ cstate' = [cstate EXCEPT ![c] = "done"]
  /\ inFlight' = inFlight - 1
  /\ epoch' = epoch + 1
  /\ crowded' = (crowded /\ inFlight > 1)
  /\ UNCHANGED <<stored, result, held, doubt, rstate, started, seen, hits, restarts>>

(* The process is told nothing can be said. The store may not have decided yet. *)
ToldUnknown(c) ==
  /\ cstate[c] \in {"sent", "applied", "dropped"} /\ known[c] = None
  /\ known' = [known EXCEPT ![c] = "unknown"]
  /\ inFlight' = inFlight - 1
  /\ epoch' = epoch + 1
  /\ doubt' = IF Bug("trust-after-unknown") THEN doubt ELSE TRUE
  /\ crowded' = (crowded /\ inFlight > 1)
  /\ UNCHANGED <<stored, cstate, result, held, rstate, started, seen, hits, restarts>>

(* A read answered from the view. *)
Hit(r) ==
  /\ rstate[r] = "idle"
  /\ IF Bug("in-flight-ignored") THEN held # Empty /\ ~doubt ELSE Usable
  /\ hits' = IF hits < 2 THEN hits + 1 ELSE hits
  /\ UNCHANGED <<stored, cstate, known, result, held, inFlight, doubt, epoch, rstate, started, seen, restarts, crowded>>

(* A read that asks the store. *)
Ask(r) ==
  /\ rstate[r] = "idle"
  /\ rstate' = [rstate EXCEPT ![r] = "asked"]
  /\ started' = [started EXCEPT ![r] = epoch]
  /\ UNCHANGED <<stored, cstate, known, result, held, inFlight, doubt, epoch, seen, hits, restarts, crowded>>

StoreAnswers(r) ==
  /\ rstate[r] = "asked"
  /\ rstate' = [rstate EXCEPT ![r] = "answered"]
  /\ seen' = [seen EXCEPT ![r] = stored]
  /\ UNCHANGED <<stored, cstate, known, result, held, inFlight, doubt, epoch, started, hits, restarts, crowded>>

Fresh(r) == epoch = started[r] /\ inFlight = 0 /\ ~doubt

AnswerArrives(r) ==
  /\ rstate[r] = "answered"
  /\ rstate' = [rstate EXCEPT ![r] = "idle"]
  /\ held' = IF Fresh(r) \/ Bug("late-answer-kept") THEN seen[r] ELSE held
  /\ UNCHANGED <<stored, cstate, known, result, inFlight, doubt, epoch, started, seen, hits, restarts, crowded>>

(* The process stops and starts again. Its store workers stop with it: a commit the store had
   not decided is decided now, one way or the other, and nothing is applied later. *)
Restart ==
  /\ restarts < MaxRestarts
  /\ restarts' = restarts + 1
  /\ \E applied \in SUBSET {c \in Commits : cstate[c] = "sent"} :
       /\ stored' = stored + Cardinality(applied)
       /\ cstate' = [c \in Commits |-> IF cstate[c] = "idle" THEN "idle" ELSE "done"]
  /\ held' = Empty
  /\ inFlight' = 0
  /\ doubt' = FALSE
  /\ epoch' = epoch + 1
  /\ rstate' = [r \in Readers |-> "idle"]
  /\ crowded' = FALSE
  /\ UNCHANGED <<known, result, started, seen, hits>>

Next ==
  \/ \E c \in Commits : Send(c) \/ Apply(c) \/ Drop(c) \/ ToldOk(c) \/ ToldFail(c) \/ ToldUnknown(c)
  \/ \E r \in Readers : Hit(r) \/ Ask(r) \/ StoreAnswers(r) \/ AnswerArrives(r)
  \/ Restart

Spec == Init /\ [][Next]_vars

(* What a read from the view answers is the fact as the store holds it at that moment. *)
ViewCurrent ==
  (IF Bug("in-flight-ignored") THEN held # Empty /\ ~doubt ELSE Usable) => held = stored

(* A witness, not a property: its violation shows a state in which the view was read twice. *)
NeverHitTwice == hits < 2
=============================================================================
