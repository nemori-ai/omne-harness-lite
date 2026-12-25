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

   Rules under test; a bad-*.cfg names in Off the rules it drops and must fail, with exit 12, on the
   property it lists:
     The handoff
     - "guard-open-work": only a main or handoff session with no open work hands off.
     - "derive-successor": the successor is named by the handoff commit, never minted afresh on a retry.
     - "one-handoff": a session that handed off does not hand off again.
     - "create-after-end": the successor is created only after the Run that handed off has ended.
     - "quiet-after-stop": if that Run ended cancelled, the baton does not wake the successor.
     - "chosen-stays": an input that chose a loop never goes along.
     - "forward-pending": the captured inputs are sent on under identities derived from the task.
     - "forward-at-end": when the Run that handed off ends, every other input still pending there is
       captured, the ones it was handed and the ones accepted after the handoff commit alike.
     - "quiet-from-archive": what is forwarded while the session it left is archived does not wake.
     - "settle-after-read": the task settles only once the successor is there and every captured input
       was taken or refused for good.
     - "never-give-up": the drive has no last attempt.
     - "record-refusal": the refusal of a forward by an archived head is its end, on record.
     Senders and sessions
     - "answer-continued": a session that handed off takes no input of a system sender; it answers with
       its successor.
     - "forward-along-line": it answers a forward so too, also the forward of a person's words.
     - "recall-first": an input a session knows already is recalled before anything else is judged.
     - "continued-before-archived": a session that handed off answers with its successor, archived or not.
     - "from-the-address": a sender begins every attempt at the session it was told to address.
     - "wait-for-successor": a successor that is not created yet leaves the sender its debt.
     Taking words back
     - "take-back-along-line": of words that left with a handoff the session says who has them now.
     - "take-back-is-kept": words taken back stay known, so that a forward sent again is recalled. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Systems,    \* inputs a system sender addresses to the origin
          Persons,    \* words a person says in a session
          Calls,      \* inputs that choose the loop they run on, sent to one session: an incoming call
          Sessions,   \* 1..n: the line can hold n - 1 handoffs
          Acts,       \* what people may do besides speaking
          Unlimited,
          MaxLosses,  \* a number, or Unlimited
          Off

Rules == {"guard-open-work", "derive-successor", "one-handoff", "create-after-end", "quiet-after-stop",
          "chosen-stays", "forward-pending", "forward-at-end", "quiet-from-archive", "settle-after-read",
          "never-give-up", "record-refusal", "answer-continued", "forward-along-line", "recall-first",
          "continued-before-archived", "from-the-address", "wait-for-successor",
          "take-back-along-line", "take-back-is-kept"}
ASSUME /\ Off \subseteq Rules /\ Acts \subseteq {"stop", "archive", "take back"}
       /\ Systems \cap Persons = {} /\ Systems \cap Calls = {} /\ Persons \cap Calls = {}
       /\ Sessions = 1..Cardinality(Sessions) /\ 1 \in Sessions

Holds(rule) == rule \notin Off
Inputs == Systems \cup Persons \cup Calls
Vias == {0} \cup Sessions
Tokens == Inputs \X Vias

VARIABLES barred,    \* BOOLEAN: the origin is a child session, or holds an unclosed background call or a barrier
          created,   \* SUBSET Sessions: the origin, and the successors created with their baton
          archived,  \* SUBSET Sessions
          succ,      \* [Sessions -> Vias]: the successor its handoff commit named; 0 before it
          run,       \* [Sessions -> "idle" | "running" | "leaving"]: leaving once it handed off
          stopped,   \* SUBSET Sessions: the Run that handed off there ended cancelled
          task,      \* [Sessions -> "none" | "open" | "settled" | "abandoned"]
          pending,   \* [Sessions -> SUBSET Tokens]: accepted and not yet taken
          handed,    \* [Sessions -> SUBSET Tokens]: of those, the ones handed to the Run
          taken,     \* [Sessions -> SUBSET Tokens]: taken by a Run of the session
          captured,  \* [Sessions -> SUBSET Tokens]: left the session with its handoff
          gone,      \* [Sessions -> SUBSET Tokens]: taken back there, or dropped by its archive
          quiet,     \* SUBSET Tokens: accepted without waking the session, and not taken
          at,        \* [Tokens -> Vias]: the session an attempt has come to; 0: it begins again
          told,      \* [Tokens -> "none" | "taken" | "refused"]: the end its sender heard
          takenBack, \* SUBSET Persons: the person was told that the words are taken back
          misled,    \* SUBSET Persons: the person was told that a Run read the words, and none had
          rest,      \* SUBSET Sessions: since a stop, no Run may start there
          broken,    \* SUBSET StepRules: what a step so far broke, of the properties that speak of a step
          losses

inputs == <<pending, handed, taken, captured, gone, quiet>>
line == <<barred, created, succ, run, stopped, task>>
sending == <<at, told, losses>>
words == <<takenBack, misled>>
vars == <<line, archived, inputs, sending, words, rest, broken>>

HandedOff(s) == succ[s] # 0
Known(s) == pending[s] \cup taken[s] \cup captured[s] \cup gone[s]
Chose(t) == t[1] \in Calls
Stays(t) == Chose(t) /\ Holds("chosen-stays")
SaidThere(t) == t[1] \notin Systems /\ t[2] = 0

Unnamed == Sessions \ (created \cup {succ[s] : s \in Sessions})
Fresh == CHOOSE s \in Unnamed : \A other \in Unnamed : s <= other

Nothing == [s \in Sessions |-> {}]
Init == /\ barred \in BOOLEAN
        /\ created = {1}
        /\ archived = {}
        /\ succ = [s \in Sessions |-> 0]
        /\ run = [s \in Sessions |-> IF s = 1 THEN "running" ELSE "idle"]
        /\ stopped = {}
        /\ task = [s \in Sessions |-> "none"]
        /\ pending = Nothing /\ handed = Nothing /\ taken = Nothing /\ captured = Nothing /\ gone = Nothing
        /\ quiet = {}
        /\ at = [t \in Tokens |-> 0]
        /\ told = [t \in Tokens |-> "none"]
        /\ takenBack = {}
        /\ misled = {}
        /\ rest = {}
        /\ broken = {}
        /\ losses = 0

(* What a waking input at s sets free: a Run there, and if s is the head, the work of all that follow. *)
RestAfterInputAt(s) == rest \ ({s} \cup IF HandedOff(s) THEN {} ELSE {o \in Sessions : ~HandedOff(o)})

-----------------------------------------------------------------------------
(* A session and its Runs. *)

(* A person speaks or calls in any open session: before its handoff, while its Run is leaving, or after it. *)
Speak(s, i) ==
  /\ s \in created \ archived /\ \A o \in Sessions : <<i, 0>> \notin Known(o)
  /\ i \notin takenBack
  /\ pending' = [pending EXCEPT ![s] = @ \cup {<<i, 0>>}]
  /\ rest' = RestAfterInputAt(s)
  /\ UNCHANGED <<line, archived, handed, taken, captured, gone, quiet, sending, words>>

(* A Run begins with all that waits, if one of it wakes. *)
StartRun(s) ==
  /\ s \in created /\ run[s] = "idle" /\ pending[s] \ quiet # {}
  /\ run' = [run EXCEPT ![s] = "running"]
  /\ handed' = [handed EXCEPT ![s] = pending[s]]
  /\ UNCHANGED <<barred, created, succ, stopped, task, archived, pending, taken, captured, gone, quiet,
                 sending, words, rest>>

(* The loop a call chose may be the one that runs; a Run that is leaving is given no call. *)
HandOver(s, t) ==
  /\ run[s] # "idle" /\ t \in pending[s] \ handed[s]
  /\ Chose(t) => run[s] = "running"
  /\ handed' = [handed EXCEPT ![s] = @ \cup {t}]
  /\ UNCHANGED <<line, archived, pending, taken, captured, gone, quiet, sending, words, rest>>

Take(s, t) ==
  /\ run[s] # "idle" /\ t \in handed[s]
  /\ handed' = [handed EXCEPT ![s] = @ \ {t}]
  /\ pending' = [pending EXCEPT ![s] = @ \ {t}]
  /\ taken' = [taken EXCEPT ![s] = @ \cup {t}]
  /\ quiet' = quiet \ {t}
  /\ UNCHANGED <<line, archived, captured, gone, sending, words, rest>>

(* An ordinary end: not while an input waits, except one held for a Run of its own. *)
Complete(s) ==
  /\ run[s] = "running" /\ handed[s] = {} /\ \A t \in pending[s] : Chose(t)
  /\ run' = [run EXCEPT ![s] = "idle"]
  /\ UNCHANGED <<barred, created, succ, stopped, task, archived, inputs, sending, words, rest>>

(* The compaction advised a handoff: one commit names the successor, opens the task and lets go of
   the inputs its Run was not handed. *)
HandOff(s) ==
  /\ run[s] = "running" /\ Unnamed # {}
  /\ (s = 1 /\ Holds("guard-open-work")) => ~barred
  /\ Holds("one-handoff") => ~HandedOff(s)
  /\ succ' = [succ EXCEPT ![s] = Fresh]
  /\ run' = [run EXCEPT ![s] = "leaving"]
  /\ task' = [task EXCEPT ![s] = "open"]
  /\ LET held == {t \in pending[s] : t \in handed[s] \/ Stays(t)}
     IN /\ captured' = [captured EXCEPT ![s] = @ \cup (pending[s] \ held)]
        /\ pending' = [pending EXCEPT ![s] = held]
  /\ UNCHANGED <<barred, created, stopped, archived, handed, taken, gone, quiet, sending, words, rest>>

(* The Run that handed off ends, completed or failed, or because somebody stops it or archives its session. *)
EndHandedOffRun(s, how) ==
  /\ run[s] = "leaving"
  /\ run' = [run EXCEPT ![s] = "idle"]
  /\ stopped' = IF how = "ended" THEN stopped ELSE stopped \cup {s}
  /\ handed' = [handed EXCEPT ![s] = {}]
  /\ LET left == IF Holds("forward-at-end") THEN {t \in pending[s] : Stays(t)} ELSE pending[s]
     IN /\ captured' = [captured EXCEPT ![s] = @ \cup (pending[s] \ left)]
        /\ IF how = "archived"
             THEN /\ gone' = [gone EXCEPT ![s] = @ \cup left]
                  /\ pending' = [pending EXCEPT ![s] = {}]
             ELSE /\ pending' = [pending EXCEPT ![s] = left]
                  /\ UNCHANGED gone
  /\ archived' = IF how = "archived" THEN archived \cup {s} ELSE archived
  /\ rest' = IF how = "ended" THEN rest ELSE {o \in Sessions : pending'[o] \subseteq quiet}
  /\ UNCHANGED <<barred, created, succ, task, taken, quiet, sending, words>>

(* Any other session is archived: a Run going on there is cancelled, what waits there is dropped. *)
ArchiveElse(s) ==
  /\ s \in created \ archived /\ run[s] # "leaving"
  /\ archived' = archived \cup {s}
  /\ run' = [run EXCEPT ![s] = "idle"]
  /\ gone' = [gone EXCEPT ![s] = @ \cup pending[s]]
  /\ pending' = [pending EXCEPT ![s] = {}]
  /\ handed' = [handed EXCEPT ![s] = {}]
  /\ UNCHANGED <<barred, created, succ, stopped, task, taken, captured, quiet, sending, words, rest>>

Archive(s) == ArchiveElse(s) \/ EndHandedOffRun(s, "archived")

Unarchive(s) ==
  /\ s \in archived
  /\ archived' = archived \ {s}
  /\ UNCHANGED <<line, inputs, sending, words, rest>>

-----------------------------------------------------------------------------
(* Senders: a system sender with an input for the origin, and the task of a session that forwards. *)

(* The input a token carries, as the session whose task forwards it had it. *)
Carried(t) == {held \in captured[t[2]] : held[1] = t[1]}

Due(t) ==
  /\ told[t] = "none"
  /\ IF t[2] = 0
       THEN t[1] \in Systems
       ELSE Holds("forward-pending") /\ task[t[2]] = "open" /\ Carried(t) # {}

Address(t) == IF t[2] = 0 THEN 1 ELSE succ[t[2]]
Head == CHOOSE s \in Sessions : ~HandedOff(s) /\ (s = 1 \/ \E o \in Sessions : succ[o] = s)
Start(t) == IF t[2] = 0 /\ ~Holds("from-the-address") THEN Head ELSE Address(t)
Place(t) == IF at[t] = 0 THEN Start(t) ELSE at[t]

(* What session s answers to token t. *)
Answer(s, t) ==
  LET recalled == t \in Known(s)
      continues == /\ HandedOff(s)
                   /\ Holds(IF t[2] = 0 THEN "answer-continued" ELSE "forward-along-line")
      shut == IF t[2] = 0 \/ Holds("record-refusal") THEN "refused" ELSE "ahead"
  IN IF s \notin created THEN IF Holds("wait-for-successor") THEN "ahead" ELSE "refused"
     ELSE IF recalled /\ (Holds("recall-first") \/ ~continues) THEN "known"
     ELSE IF s \in archived /\ ~Holds("continued-before-archived") THEN shut
     ELSE IF continues THEN "continued"
     ELSE IF s \in archived THEN shut
     ELSE "taken"

(* It was accepted without waking before, or the session it left is archived now: nothing starts by itself. *)
WakesNobody(t) == t[2] # 0 /\ (Carried(t) \cap quiet # {} \/ t[2] \in archived)
SentQuietly(t) == WakesNobody(t) /\ (Carried(t) \cap quiet # {} \/ Holds("quiet-from-archive"))

(* One hop. A token just taken is not told yet: its sender may lose the answer and begin again. Ahead changes
   nothing: the sender asks again, from there or, after Lose, from the start. *)
Deliver(t) ==
  /\ Due(t)
  /\ LET s == Place(t)
         answer == Answer(s, t)
     IN /\ at' = [at EXCEPT ![t] = CASE answer = "continued" -> succ[s]
                                     [] answer \in {"taken", "ahead"} -> s
                                     [] OTHER -> 0]
        /\ told' = [told EXCEPT ![t] = CASE answer = "known" -> "taken"
                                         [] answer = "refused" -> "refused"
                                         [] OTHER -> "none"]
        /\ IF answer = "taken"
             THEN /\ pending' = [pending EXCEPT ![s] = @ \cup {t}]
                  /\ quiet' = IF SentQuietly(t) THEN quiet \cup {t} ELSE quiet
                  /\ rest' = IF WakesNobody(t) THEN rest ELSE RestAfterInputAt(s)
             ELSE UNCHANGED <<pending, quiet, rest>>
  /\ UNCHANGED <<line, archived, handed, taken, captured, gone, losses, words>>

Lose(t) ==
  /\ MaxLosses # Unlimited => losses < MaxLosses
  /\ at[t] # 0 \/ (t[2] # 0 /\ told[t] # "none" /\ task[t[2]] = "open")
  /\ at' = [at EXCEPT ![t] = 0]
  /\ told' = [told EXCEPT ![t] = "none"]
  /\ losses' = IF MaxLosses = Unlimited THEN losses ELSE losses + 1
  /\ UNCHANGED <<line, archived, inputs, words, rest>>

(* The baton comes with the creation; it wakes the first Run unless the work was stopped. *)
CreateSuccessor(s) ==
  /\ task[s] = "open"
  /\ Holds("create-after-end") => run[s] # "leaving"
  /\ \E new \in Sessions \ created :
       /\ Holds("derive-successor") => new = succ[s]
       /\ created' = created \cup {new}
       /\ run' = IF s \in stopped /\ Holds("quiet-after-stop") THEN run ELSE [run EXCEPT ![new] = "running"]
  /\ UNCHANGED <<barred, succ, stopped, task, archived, inputs, sending, words, rest>>

Settle(s) ==
  /\ task[s] = "open"
  /\ Holds("settle-after-read") =>
       /\ succ[s] \in created
       /\ \A t \in captured[s] : told[<<t[1], s>>] # "none"
  /\ task' = [task EXCEPT ![s] = "settled"]
  /\ UNCHANGED <<barred, created, succ, run, stopped, archived, inputs, sending, words, rest>>

GiveUp(s) ==
  /\ ~Holds("never-give-up") /\ task[s] = "open"
  /\ task' = [task EXCEPT ![s] = "abandoned"]
  /\ UNCHANGED <<barred, created, succ, run, stopped, archived, inputs, sending, words, rest>>

-----------------------------------------------------------------------------
(* A person takes words back. That words left a session with its handoff stays so for good, so the walk from
   one session to the next is one step here: only the last one judges. *)

RECURSIVE Follow(_, _)
Follow(s, t) == IF t \in captured[s] /\ Holds("take-back-along-line") THEN Follow(succ[s], <<t[1], s>>)
                ELSE <<s, t>>

TakeBack(i) ==
  \E said \in Sessions :
    /\ <<i, 0>> \in Known(said)
    /\ LET end == Follow(said, <<i, 0>>)
           s == end[1]
           t == end[2]
       IN \/ /\ t \in pending[s] \ handed[s]
             /\ pending' = [pending EXCEPT ![s] = @ \ {t}]
             /\ gone' = IF Holds("take-back-is-kept") THEN [gone EXCEPT ![s] = @ \cup {t}] ELSE gone
             /\ takenBack' = takenBack \cup {i}
             /\ UNCHANGED misled
          \/ /\ t \in captured[s] /\ \A o \in Sessions, v \in Vias : <<i, v>> \notin handed[o] \cup taken[o]
             /\ misled' = misled \cup {i}
             /\ UNCHANGED <<pending, gone, takenBack>>
  /\ UNCHANGED <<line, archived, handed, taken, captured, quiet, sending, rest>>

-----------------------------------------------------------------------------
(* Properties of a step. TLC reads them off the state after it, so that breaking one is an invariant violated. *)

StepRules == {"input left behind", "captured set reopened", "refused elsewhere", "started after a stop"}

Broken(rule) ==
  CASE (* What the end of the Run that handed off leaves pending is a call. *)
       rule = "input left behind" ->
         \E s \in Sessions : run[s] = "leaving" /\ run'[s] = "idle" /\ \E t \in pending'[s] : ~Chose(t)
       (* What left the session with its handoff is a closed set once that Run ended. *)
    [] rule = "captured set reopened" ->
         \E s \in Sessions : HandedOff(s) /\ run[s] # "leaving" /\ captured'[s] # captured[s]
       (* A sender hears that nobody takes its input only while the head of the line is archived. *)
    [] rule = "refused elsewhere" ->
         /\ \E t \in Tokens : told[t] # "refused" /\ told'[t] = "refused"
         /\ \A s \in created : HandedOff(s) \/ s \notin archived
       (* After the Run that handed off was cancelled no Run starts in a session of the line where nothing
          waited, until an input that wakes comes: words said there, a new input, or one forwarded that waited
          before the stop. *)
    [] rule = "started after a stop" ->
         \E s \in rest : run[s] = "idle" /\ run'[s] # "idle"

Noted == broken' = broken \cup {rule \in StepRules : Broken(rule)}

-----------------------------------------------------------------------------
Step ==
  \/ \E s \in Sessions :
       \/ \E i \in Persons \cup Calls : Speak(s, i)
       \/ StartRun(s) \/ Complete(s) \/ HandOff(s) \/ EndHandedOffRun(s, "ended")
       \/ CreateSuccessor(s) \/ Settle(s) \/ GiveUp(s)
       \/ "stop" \in Acts /\ EndHandedOffRun(s, "stopped")
       \/ "archive" \in Acts /\ (Archive(s) \/ Unarchive(s))
       \/ \E t \in Tokens : HandOver(s, t) \/ Take(s, t)
  \/ \E t \in Tokens : Deliver(t) \/ Lose(t)
  \/ "take back" \in Acts /\ \E i \in Persons : TakeBack(i)

Next == Step /\ Noted
Spec == Init /\ [][Next]_vars

(* What some process must do. None of these steps can happen without end, so one fairness serves them all;
   nothing makes a person act, a Run hand off, or an answer get lost. *)
Progress ==
  /\ \/ \E s \in Sessions :
          \/ StartRun(s) \/ EndHandedOffRun(s, "ended") \/ CreateSuccessor(s) \/ Settle(s)
          \/ \E t \in Tokens : HandOver(s, t) \/ Take(s, t)
     \/ \E t \in Tokens : Deliver(t)
  /\ Noted

FairSpec == Spec /\ WF_vars(Progress)

-----------------------------------------------------------------------------
TypeOK ==
  /\ barred \in BOOLEAN
  /\ created \subseteq Sessions /\ archived \subseteq created /\ stopped \subseteq Sessions
  /\ succ \in [Sessions -> Vias]
  /\ run \in [Sessions -> {"idle", "running", "leaving"}]
  /\ task \in [Sessions -> {"none", "open", "settled", "abandoned"}]
  /\ \A s \in Sessions :
       /\ handed[s] \subseteq pending[s] /\ Known(s) \subseteq Tokens
       /\ Cardinality(Known(s)) = Cardinality(pending[s]) + Cardinality(taken[s])
                                  + Cardinality(captured[s]) + Cardinality(gone[s])
  /\ quiet \subseteq Tokens /\ at \in [Tokens -> Vias] /\ told \in [Tokens -> {"none", "taken", "refused"}]
  /\ takenBack \subseteq Persons /\ misled \subseteq Persons /\ rest \subseteq Sessions
  /\ broken \subseteq StepRules

NoHandoffWithOpenWork == barred => ~HandedOff(1)

(* The one session of a line that goes on with its work; none for a while, between the two commits. *)
OneHeadPerLine == Cardinality({s \in created : ~HandedOff(s)}) <= 1

SuccessorAfterTheEnd == \A s \in Sessions : run[s] = "leaving" => succ[s] \notin created

ArchivedIsStill == \A s \in archived : run[s] = "idle" /\ pending[s] = {}

(* An input waits, was taken, was taken back or was dropped in one session, under one identity. *)
EachInputInOneSession ==
  \A i \in Inputs :
    Cardinality({<<s, t>> \in Sessions \X Tokens : t[1] = i /\ t \in pending[s] \cup taken[s] \cup gone[s]}) <= 1

(* What LineWalk says of one input that is sent along the line. The segments are numbered as they are named. *)
Sent == {t \in Tokens : t[1] \in Systems \/ t[2] # 0}
Walk(t) == INSTANCE LineWalk
             WITH Length <- Cardinality(Sessions), From <- t[2] + 1, RecallFirst <- TRUE,
                  gone <- Cardinality({s \in Sessions : HandedOff(s)}),
                  known <- {s \in Sessions : t \in Known(s)}, at <- at[t]

(* Wherever an input that is sent along the line has come to, by an attempt or by being accepted, every segment
   between its address and there has handed off and does not know it. LineWalk shows that it is inductive. *)
NothingBehind == \A t \in Sent : Walk(t)!TypeOK /\ Walk(t)!NothingBehind
FollowsTheLine == [][\A t \in Sent : Walk(t)!Moves]_vars

(* Every input that left with a settled handoff was accepted on the line, or its refusal is on record. *)
NoDroppedPendingInputs ==
  \A s \in Sessions : task[s] = "settled" =>
    /\ succ[s] \in created
    /\ \A t \in captured[s] : \/ told[<<t[1], s>>] = "refused"
                              \/ \E other \in Sessions : <<t[1], s>> \in Known(other)

(* What waits in a session whose handed-off Run has ended was said or called there. *)
OnlyPersonsWakeAfterHandoff ==
  \A s \in Sessions : (HandedOff(s) /\ run[s] # "leaving") => \A t \in pending[s] : SaidThere(t)

AChosenLoopStays == \A s \in Sessions : \A t \in captured[s] : ~Chose(t)

RefusedIsNowhere == \A t \in Tokens : told[t] = "refused" => \A s \in Sessions : t \notin Known(s)

TakenBackIsNeverRead == \A i \in takenBack, s \in Sessions, v \in Vias : <<i, v>> \notin taken[s]
NobodyIsMisled == misled = {}

NoInputLeftBehind == "input left behind" \notin broken
CapturedIsClosed == "captured set reopened" \notin broken
OnlyAnArchivedHeadRefuses == "refused elsewhere" \notin broken
AStopIsAStop == "started after a stop" \notin broken

(* It was processed, taken back, dropped by an archive or refused; or it waits without waking anybody. *)
HasEnd(i) ==
  \E v \in Vias : \/ told[<<i, v>>] = "refused"
                  \/ \E s \in Sessions : \/ <<i, v>> \in taken[s] \cup gone[s]
                                         \/ <<i, v>> \in pending[s] \cap quiet /\ run[s] = "idle"
Accepted(i) == \E s \in Sessions : <<i, 0>> \in Known(s)
HandoffDone(s) == task[s] = "settled" /\ run[s] # "leaving"

(* When no process has a step to take, every handoff is done and every input has its end. *)
DoneWhenStill ==
  ~ENABLED <<Progress>>_vars =>
    /\ \A s \in Sessions : HandedOff(s) => HandoffDone(s)
    /\ \A i \in Inputs : i \in Systems \/ Accepted(i) => HasEnd(i)

EventuallyHandedOff == \A s \in Sessions : HandedOff(s) ~> HandoffDone(s)
EventuallyProcessed == \A i \in Inputs : (i \in Systems \/ Accepted(i)) ~> HasEnd(i)
==============================================================================
