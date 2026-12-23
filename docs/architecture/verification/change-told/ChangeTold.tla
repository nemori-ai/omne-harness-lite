---------------------------- MODULE ChangeTold ----------------------------
(* How an agent hears what others changed. A person changes a file the agent has touched. The     *)
(* change is on record in the store of the workspace. Before each step, and once more before a     *)
(* round ends, the session asks what is new since the place it has got to, and writes the reminder *)
(* and the new place in one commit. The agent then acts on what it knows; a write says which       *)
(* content it was made from. omne may stop at any moment and the session loses what had not passed *)
(* the gate; its history may be compacted.                                                         *)
EXTENDS Naturals, FiniteSets
CONSTANTS
  Together,    \* TRUE: the reminder and the place it got to are one commit
  AskAtEnd,    \* TRUE: asked when the agent says it is done, before its work is landed
  AskLast,     \* TRUE: asked once more when all that has to agree to the end has agreed
  Conditional, \* TRUE: a write that was made from an older content is not done
  AsEvent,     \* TRUE: said once. FALSE: kept as a state that is said in full again after a stop or a compaction
  MaxChanges, MaxCrash, MaxCompact, MaxRounds
VARIABLES
  file,     \* store of the workspace: how many changes by others the file has had
  lost,     \* changes the agent wrote over without having heard of them
  log,      \* the session: [place, heard]; heard[i] = how often change i is told in the history
  disk,     \* what of it is on disk
  knows,    \* the newest change the model has been sent
  plan,     \* the change the write in hand was made from, or 99
  phase,    \* "ask", "send", "act", "end", "land", "last", "closing", "closed"
  asked,    \* the newest change when it was asked the last time
  landed,   \* the newest change when the landing was over
  up, crash, compact, rounds
vars == <<file, lost, log, disk, knows, plan, phase, asked, landed, up, crash, compact, rounds>>
Ids == 1..MaxChanges
None == 99
Start0 == [place |-> 0, heard |-> [i \in Ids |-> 0]]
Init ==
  /\ file = 0 /\ lost = {} /\ log = Start0 /\ disk = Start0 /\ knows = 0 /\ plan = None
  /\ phase = "ask" /\ asked = 0 /\ landed = 0 /\ up = TRUE /\ crash = 0 /\ compact = 0 /\ rounds = 1

Person ==
  /\ file < MaxChanges /\ file' = file + 1
  /\ UNCHANGED <<lost, log, disk, knows, plan, phase, asked, landed, up, crash, compact, rounds>>

Say(l, upto) == [i \in Ids |-> IF i > l.place /\ i <= upto THEN l.heard[i] + 1 ELSE l.heard[i]]
AskFor(next) ==
  /\ asked' = file
  /\ IF Together THEN log' = [place |-> file, heard |-> Say(log, file)] /\ phase' = next
     ELSE log' = [log EXCEPT !.heard = Say(log, file)] /\ phase' = (IF next = "send" THEN "note" ELSE next)
AskBefore ==
  /\ up /\ phase = "ask" /\ AskFor("send")
  /\ UNCHANGED <<file, lost, disk, knows, plan, landed, up, crash, compact, rounds>>
Note ==
  /\ up /\ phase = "note" /\ phase' = "send" /\ log' = [log EXCEPT !.place = asked] /\ disk' = disk
  /\ UNCHANGED <<file, lost, knows, plan, asked, landed, up, crash, compact, rounds>>
(* Anything else that leaves omne takes the log through the gate as it stands, at any moment. *)
Gate ==
  /\ up /\ disk # log /\ disk' = log
  /\ UNCHANGED <<file, lost, log, knows, plan, phase, asked, landed, up, crash, compact, rounds>>
(* Through the gate, and to the model. *)
Send ==
  /\ up /\ phase = "send" /\ disk' = log /\ knows' = asked /\ phase' = "act" /\ plan' = asked
  /\ UNCHANGED <<file, lost, log, asked, landed, up, crash, compact, rounds>>
(* The model writes from what it knew. A write from an older content is refused, and shows the new. *)
Write ==
  /\ up /\ phase = "act" /\ plan # None /\ plan' = None /\ phase' = "ask"
  /\ lost' = (IF ~Conditional THEN lost \cup {i \in Ids : i > plan /\ i <= file} ELSE lost)
  /\ UNCHANGED <<file, log, disk, knows, asked, landed, up, crash, compact, rounds>>
SaysDone ==
  /\ up /\ phase = "act" /\ phase' = "end"
  /\ UNCHANGED <<file, lost, log, disk, knows, plan, asked, landed, up, crash, compact, rounds>>
(* It says it is done: asked. Then its work is landed, which can take long; others go on meanwhile. *)
AskFirst ==
  /\ up /\ phase = "end" /\ phase' = (IF AskAtEnd /\ file > log.place THEN "ask" ELSE "land")
  /\ UNCHANGED <<file, lost, log, disk, knows, plan, asked, landed, up, crash, compact, rounds>>
Land ==
  /\ up /\ phase = "land" /\ phase' = "last" /\ landed' = file
  /\ UNCHANGED <<file, lost, log, disk, knows, plan, asked, up, crash, compact, rounds>>
AskAgain ==
  /\ up /\ phase = "last" /\ phase' = (IF AskLast /\ file > log.place THEN "ask" ELSE "closing")
  /\ asked' = (IF AskLast THEN file ELSE asked)
  /\ UNCHANGED <<file, lost, log, disk, knows, plan, landed, up, crash, compact, rounds>>
(* The end of the round is one commit. What comes between the last question and it is told next round. *)
Close ==
  /\ up /\ phase = "closing" /\ phase' = "closed" /\ disk' = log
  /\ UNCHANGED <<file, lost, log, knows, plan, asked, landed, up, crash, compact, rounds>>
NewRound ==
  /\ up /\ phase = "closed" /\ rounds < MaxRounds /\ rounds' = rounds + 1 /\ phase' = "ask"
  /\ UNCHANGED <<file, lost, log, disk, knows, plan, asked, landed, up, crash, compact>>

Again(l) == IF AsEvent THEN l ELSE [l EXCEPT !.heard = [i \in Ids |-> IF i <= l.place THEN l.heard[i] + 1 ELSE l.heard[i]]]
Compact ==
  /\ up /\ compact < MaxCompact /\ phase = "ask" /\ compact' = compact + 1 /\ log' = Again(log) /\ disk' = log'
  /\ UNCHANGED <<file, lost, knows, plan, phase, asked, landed, up, crash, rounds>>
Stop ==
  /\ up /\ crash < MaxCrash /\ crash' = crash + 1 /\ up' = FALSE /\ log' = disk /\ plan' = None
  /\ phase' = (IF phase = "closed" THEN "closed" ELSE "ask")
  /\ UNCHANGED <<file, lost, disk, knows, asked, landed, compact, rounds>>
Restart ==
  /\ ~up /\ up' = TRUE /\ log' = Again(log)
  /\ UNCHANGED <<file, lost, disk, knows, plan, phase, asked, landed, crash, compact, rounds>>
Next == Gate \/ Person \/ AskBefore \/ Note \/ Send \/ Write \/ SaysDone \/ AskFirst \/ Land \/ AskAgain \/ Close \/ NewRound \/ Compact \/ Stop \/ Restart
Spec == Init /\ [][Next]_vars /\ WF_vars(AskBefore) /\ WF_vars(Note) /\ WF_vars(Send) /\ WF_vars(Restart)
             /\ WF_vars(Write) /\ WF_vars(AskFirst) /\ WF_vars(Land) /\ WF_vars(AskAgain) /\ WF_vars(Close) /\ WF_vars(NewRound)
(* A change is told at most once. *)
AtMostOnce == \A i \in Ids : log.heard[i] <= 1
(* What the place has gone past was told. *)
NoneSkipped == phase # "note" => \A i \in Ids : i <= log.place => log.heard[i] >= 1
(* The agent never writes over a change it has not heard of. *)
NeverBlind == lost = {}
(* A round does not end while a change that was there when its work had landed is untold. *)
EndsKnowing == phase = "closed" => \A i \in Ids : (i <= landed \/ i <= asked) => log.heard[i] >= 1
(* While it works, it hears of every change. *)
Heard == \A i \in Ids : (file >= i /\ phase # "closed") ~> (log.heard[i] >= 1 \/ phase = "closed")
NeverHeardAfterStop == ~(crash > 0 /\ log.heard[1] = 1 /\ phase = "closed")
NeverOneMoreStep == ~(phase = "last" /\ file > log.place)
=============================================================================
