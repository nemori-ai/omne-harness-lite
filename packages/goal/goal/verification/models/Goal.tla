---------------------------- MODULE Goal ----------------------------
(* The goal of one line of work: the person's or creator's commands, the *)
(* judge's observations, the continuation protocol and the run that      *)
(* carries it, over the sessions the work is handed on through.          *)
(* AgentSets says whether the assembly lets the agent of a session set   *)
(* its goal: where it does, the agent sets a goal while nobody attends   *)
(* and none is live, and that is all a tool call of the agent changes.   *)
(* The judge's verdict is taken from the truth at the moment it starts:  *)
(* this model is about races and replays, not about judging quality.     *)
EXTENDS Naturals, FiniteSets

CONSTANTS Attended, AgentSets, MaxGen, MaxRev, Budget, Faults,
          Examined, MaxEpoch, MaxExams, MaxSegs

VARIABLES state, gen, rev, round, pauseBy, outcome,
          holds, runAlive, runDied,
          obs, lastObs, reserved, accepted, card,
          settles, continues, cause, badPass, wrongAchieve, staleCard,
          epoch, wseg, xtruth, batch, exam, exams, sentKeys, resent, wrongExam, byWorker,
          agentStrayed, seg, stray, strayCounted, twoLive

(* seg is the session of the line the work is in, from 1; stray is a run    *)
(* the person opened in a session after it handed the work on.              *)
lvars == << seg, stray, strayCounted, twoLive >>

(* What an examined criterion adds. The last write of the worker stands at  *)
(* its number in its session: epoch counts the writes of session wseg, and  *)
(* a session counts from 1, as a provider may number the calls it is given; *)
(* xtruth is whether that criterion holds now; batch is in the examiner's   *)
(* hands; exam is the last reading it handed in, with what it looked at.    *)
xvars == << epoch, wseg, xtruth, batch, exam, exams, sentKeys, resent, wrongExam, byWorker >>

vars == << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied,
           obs, lastObs, reserved, accepted, card,
           settles, continues, cause, badPass, wrongAchieve, staleCard,
           epoch, wseg, xtruth, batch, exam, exams, sentKeys, resent, wrongExam, byWorker,
           agentStrayed, seg, stray, strayCounted, twoLive >>

None == [k |-> "none"]
Keys == (1..MaxGen) \X (0..MaxRev) \X (0..(Budget + 1))
Live == state \in {"active", "paused"}
Bump(n) == IF n < 2 THEN n + 1 ELSE 2
Fault(f) == f \in Faults
Place == << wseg, epoch >>
SamePlace(a, b) == a = b \/ (Fault("bare-position") /\ a[2] = b[2])

Init ==
  /\ state = "none" /\ gen = 0 /\ rev = 0 /\ round = 0
  /\ pauseBy = "none" /\ outcome = "none"
  /\ holds = FALSE /\ runAlive = FALSE /\ runDied = FALSE
  /\ obs = None /\ lastObs = None /\ card = None
  /\ reserved = {} /\ accepted = [k \in Keys |-> 0]
  /\ settles = [g \in 1..MaxGen |-> 0] /\ continues = [k \in Keys |-> 0]
  /\ cause = "init" /\ badPass = FALSE /\ wrongAchieve = FALSE /\ staleCard = FALSE
  /\ epoch = 0 /\ wseg = 1 /\ xtruth = FALSE /\ batch = None /\ exam = None /\ exams = 0
  /\ sentKeys = {} /\ resent = FALSE /\ wrongExam = FALSE /\ byWorker = FALSE
  /\ agentStrayed = FALSE
  /\ seg = 1 /\ stray = FALSE /\ strayCounted = FALSE /\ twoLive = FALSE

(* What a revision leaves of the examined criterion: touched, its reading    *)
(* and the batch it is in go, and what it asks may hold or not; untouched,  *)
(* both stand. `old` marks what is read of a criterion as it no longer is:  *)
(* only the fault leaves it behind.                                         *)
Touches == IF Examined THEN BOOLEAN ELSE {FALSE}
After(t, x) ==
  IF ~t \/ x = None THEN x
  ELSE IF Fault("keep-touched") THEN [x EXCEPT !.old = TRUE] ELSE None
Revised(t) ==
  /\ batch' = After(t, batch) /\ exam' = After(t, exam)
  /\ IF t THEN xtruth' \in BOOLEAN ELSE UNCHANGED xtruth
  /\ UNCHANGED << epoch, wseg, sentKeys, resent, wrongExam, byWorker >>

(* ---- writes of the goal store ---- *)
SetGoal(c) ==
  /\ gen < MaxGen
  /\ gen' = gen + 1 /\ rev' = 0 /\ round' = 0
  /\ state' = "active" /\ pauseBy' = "none" /\ outcome' = "none"
  /\ holds' = FALSE /\ cause' = c
  /\ epoch' = 0 /\ wseg' = seg /\ xtruth' = FALSE /\ batch' = None /\ exam' = None /\ exams' = 0
  /\ UNCHANGED << settles, sentKeys, resent, wrongExam, byWorker >>

Settle(o, c) ==
  /\ state' = "settled" /\ outcome' = o /\ pauseBy' = "none" /\ cause' = c
  /\ settles' = [settles EXCEPT ![gen] = Bump(@)]
  /\ UNCHANGED << gen, rev, round, holds >>

(* ---- the person (attended sessions only) ---- *)
AgentPropose ==
  /\ Attended
  /\ card' = [k |-> "card", g |-> gen, r |-> rev, live |-> Live]
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied,
                  obs, lastObs, reserved, accepted, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

CardCurrent == card.g = gen /\ card.r = rev /\ card.live = Live

PersonConfirm ==
  /\ Attended /\ card # None
  /\ CardCurrent \/ Fault("no-base-check")
  /\ staleCard' = (staleCard \/ ~CardCurrent)
  /\ IF Live
       THEN /\ rev < MaxRev
            /\ rev' = rev + 1 /\ cause' = "person"
            /\ \E t \in Touches : Revised(t)
               \* Stopped by its budget it goes on only with more of it: what was used counts from the raise.
            /\ \E more \in (IF pauseBy = "budget" THEN BOOLEAN ELSE {FALSE}) :
                 IF pauseBy = "budget" /\ ~more
                   THEN UNCHANGED << state, pauseBy, round, exams >>
                   ELSE /\ state' = "active" /\ pauseBy' = "none"
                        /\ round' = (IF more THEN 0 ELSE round)
                        /\ exams' = (IF more THEN 0 ELSE exams)
            /\ UNCHANGED << gen, outcome, holds, settles >>
       ELSE SetGoal("person")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve >>

PersonEdit ==
  /\ Attended /\ Live /\ rev < MaxRev
  /\ rev' = rev + 1 /\ cause' = "person"
  /\ \E t \in Touches : Revised(t)
  /\ UNCHANGED << state, gen, round, pauseBy, outcome, holds, runAlive, runDied,
                  obs, lastObs, reserved, accepted, card, settles, continues,
                  badPass, wrongAchieve, staleCard, exams >>

PersonPause ==
  /\ Attended /\ state = "active"
  /\ state' = "paused" /\ pauseBy' = "person" /\ cause' = "person"
  /\ UNCHANGED << gen, rev, round, outcome, holds, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

PersonResume ==
  /\ Attended /\ state = "paused" /\ pauseBy # "budget"
  /\ state' = "active" /\ pauseBy' = "none" /\ cause' = "person"
  /\ UNCHANGED << gen, rev, round, outcome, holds, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

PersonCancel ==
  /\ Attended
  /\ Live \/ (Fault("resettle") /\ state = "settled")
  /\ Settle("cancelled", "person")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

PersonSettleByExit ==
  /\ Attended /\ state = "paused" /\ pauseBy \in {"judge", "budget"}
  /\ Settle("exit", "person")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

AgentPause ==   \* only as an injected fault: the agent has no such command
  /\ Fault("agent-pause") /\ state = "active"
  /\ state' = "paused" /\ pauseBy' = "person" /\ cause' = "agent"
  /\ UNCHANGED << gen, rev, round, outcome, holds, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

(* ---- the agent of an unattended session, where the assembly lets it set ---- *)
AgentSet ==
  /\ AgentSets /\ ~Attended /\ ~Live
  /\ SetGoal("agent")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve, staleCard >>

(* ---- the creator of an unattended session ---- *)
CreatorSet ==
  /\ ~Attended /\ ~Live
  /\ SetGoal("creator")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve, staleCard >>

CreatorCancel ==
  /\ ~Attended /\ Live
  /\ Settle("cancelled", "creator")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

Abort ==
  /\ ~Attended /\ state = "active" /\ runDied
  /\ Settle("aborted", "creator")
  /\ UNCHANGED << runAlive, runDied, obs, lastObs, reserved, accepted, card,
                  continues, badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

(* ---- the run ---- *)
Wake ==
  /\ ~runAlive
  /\ Attended \/ (state = "active" /\ ~runDied)
  /\ runAlive' = TRUE /\ runDied' = FALSE
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, obs, lastObs,
                  reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

Work ==
  /\ runAlive /\ state = "active"
  /\ holds' \in BOOLEAN
  /\ IF Examined
       THEN /\ wseg' = seg /\ xtruth' \in BOOLEAN
            /\ IF wseg = seg THEN epoch < MaxEpoch /\ epoch' = epoch + 1 ELSE epoch' = 1
            /\ UNCHANGED << batch, exam, exams, sentKeys, resent, wrongExam, byWorker >>
       ELSE UNCHANGED xvars
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>

RunDie ==
  /\ runAlive
  /\ runAlive' = FALSE /\ runDied' = TRUE /\ obs' = None
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, lastObs,
                  reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

ExamFresh == exam # None /\ exam.g = gen /\ ~exam.old /\ exam.e = Place
ExamSeen  == exam # None /\ exam.g = gen
               /\ (SamePlace(exam.e, Place) \/ Fault("stale-exam"))
BatchOut  == batch # None /\ batch.g = gen /\ SamePlace(batch.e, Place)

Verdicts ==
  IF holds /\ (~Examined \/ Fault("skip-exam") \/ (ExamSeen /\ exam.v = "holds"))
    THEN {"achieved"}
  ELSE IF holds /\ Examined /\ ~ExamSeen
    THEN IF BatchOut /\ ~Fault("resend") THEN {"wait"}
         ELSE IF exams < MaxExams \/ Fault("no-exam-budget") THEN {"examine"}
         ELSE {"budget"}
  ELSE IF round >= Budget /\ ~Fault("no-budget") THEN {"budget"}
  ELSE {"continue", "stop"}

StartObserve ==
  /\ runAlive /\ obs = None /\ state = "active"
  /\ \E v \in Verdicts : obs' = [k |-> "obs", g |-> gen, r |-> rev, n |-> round, e |-> Place, v |-> v]
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied, lastObs,
                  reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

PassIdle ==   \* a completion candidate while no goal is in progress
  /\ runAlive /\ obs = None /\ state # "active"
  /\ runAlive' = FALSE
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

ObsCurrent ==
  /\ obs.g = gen
  /\ obs.r = rev \/ Fault("no-rev-check")
  /\ obs.n = round \/ Fault("no-round-check")
  /\ SamePlace(obs.e, Place) \/ Fault("no-epoch-check")

(* The budget is used up: the person is asked where one attends, and the    *)
(* goal settles by that exit where nobody does.                             *)
Spent ==
  IF Attended /\ ~Fault("budget-settles")
    THEN /\ state' = "paused" /\ pauseBy' = "budget" /\ cause' = "judge"
         /\ UNCHANGED << gen, rev, round, outcome, holds, settles >>
    ELSE Settle("exit", "judge")

ApplyObs ==
  /\ runAlive /\ obs # None
  /\ IF state # "active"
       THEN /\ runAlive' = FALSE /\ obs' = None
            /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runDied, lastObs,
                            reserved, settles, continues, cause, badPass, wrongAchieve >>
            /\ UNCHANGED xvars
       ELSE IF ~ObsCurrent
         THEN /\ obs' = None
              /\ runAlive' = (IF Fault("stale-pass") THEN FALSE ELSE runAlive)
              /\ badPass' = (badPass \/ Fault("stale-pass"))
              /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runDied, lastObs,
                              reserved, settles, continues, cause, wrongAchieve >>
              /\ UNCHANGED xvars
         ELSE CASE obs.v = "achieved" ->
                     /\ Settle("achieved", "judge") /\ runAlive' = FALSE /\ obs' = None
                     /\ wrongAchieve' = (wrongAchieve \/ obs.r # rev)
                     /\ wrongExam' = (wrongExam \/ (Examined /\ ~(ExamFresh /\ exam.v = "holds")))
                     /\ UNCHANGED << runDied, lastObs, reserved, continues, badPass,
                                     epoch, wseg, xtruth, batch, exam, exams, sentKeys, resent, byWorker >>
                [] obs.v = "examine" ->   \* the round ends; the batch goes to the examiner once
                     /\ runAlive' = FALSE /\ obs' = None
                     /\ batch' = [g |-> gen, r |-> rev, e |-> Place, old |-> FALSE]
                     /\ resent' = (resent \/ << gen, rev, Place >> \in sentKeys)
                     /\ sentKeys' = sentKeys \cup { << gen, rev, Place >> }
                     /\ exams' = (IF exams <= MaxExams THEN exams + 1 ELSE exams)
                     /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runDied, lastObs,
                                     reserved, settles, continues, cause, badPass, wrongAchieve,
                                     epoch, wseg, xtruth, exam, wrongExam, byWorker >>
                [] obs.v = "wait" ->      \* the batch is out: the round ends and is not counted
                     /\ runAlive' = FALSE /\ obs' = None
                     /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runDied, lastObs,
                                     reserved, settles, continues, cause, badPass, wrongAchieve >>
                     /\ UNCHANGED xvars
                [] obs.v = "budget" ->
                     /\ Spent /\ runAlive' = FALSE /\ obs' = None
                     /\ UNCHANGED << runDied, lastObs, reserved, continues, badPass, wrongAchieve >>
                     /\ UNCHANGED xvars
                [] obs.v = "stop" ->
                     /\ runAlive' = FALSE /\ obs' = None
                     /\ IF Attended \/ Fault("pause-unattended")
                          THEN /\ state' = "paused" /\ pauseBy' = "judge" /\ cause' = "judge"
                               /\ UNCHANGED << gen, rev, round, outcome, holds, settles >>
                          ELSE Settle("unattainable", "judge")
                     /\ UNCHANGED << runDied, lastObs, reserved, continues, badPass, wrongAchieve >>
                     /\ UNCHANGED xvars
                [] obs.v = "continue" ->
                     /\ round' = round + 1
                     /\ reserved' = reserved \cup { << gen, rev, round + 1 >> }
                     /\ continues' = [continues EXCEPT ![ << obs.g, obs.r, obs.n >> ] = Bump(@)]
                     /\ lastObs' = obs /\ obs' = None /\ cause' = "judge"
                     /\ UNCHANGED << state, gen, rev, pauseBy, outcome, holds, runAlive, runDied,
                                     settles, badPass, wrongAchieve >>
                     /\ UNCHANGED xvars
  /\ UNCHANGED << accepted, card, staleCard >>

Replay ==   \* the extension call is replayed after a crash
  /\ runAlive /\ obs = None /\ lastObs # None
  /\ obs' = lastObs
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied, lastObs,
                  reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

Deliver ==  \* the session takes the continuation reminder; it may be handed over again
  /\ \E k \in reserved :
       /\ accepted[k] = 0 \/ Fault("no-dedup")
       /\ accepted' = [accepted EXCEPT ![k] = Bump(@)]
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied,
                  obs, lastObs, reserved, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard >>
  /\ UNCHANGED xvars

(* ---- the examiner ---- *)
BatchCurrent == batch.g = gen /\ ~batch.old /\ batch.e = Place

Handed(v) == [g |-> batch.g, r |-> batch.r, e |-> batch.e, v |-> v, old |-> batch.old]

ExaminerSubmit ==   \* the readings of the batch come in, or its round ended without them
  /\ Examined /\ batch # None
  /\ \E v \in {IF xtruth THEN "holds" ELSE "broken", "cannot"} :
       LET counts == state = "active" /\ (BatchOut \/ Fault("stale-submit"))
       IN /\ batch' = None
          /\ IF ~counts
               THEN /\ exam' = (IF state = "paused" /\ BatchCurrent THEN Handed(v) ELSE exam)
                    /\ UNCHANGED << state, round, outcome, pauseBy, cause, settles,
                                    reserved, continues, wrongExam >>
               ELSE /\ exam' = Handed(v)
                    /\ IF runAlive
                         THEN UNCHANGED << state, round, outcome, pauseBy, cause, settles,
                                           reserved, continues, wrongExam >>
                         ELSE IF v = "holds"
                           THEN /\ Settle("achieved", "judge")
                                /\ wrongExam' = (wrongExam \/ ~BatchCurrent)
                                /\ UNCHANGED << reserved, continues >>
                           ELSE IF round >= Budget
                             THEN /\ Spent
                                  /\ UNCHANGED << reserved, continues, wrongExam >>
                             ELSE /\ round' = round + 1
                                  /\ reserved' = reserved \cup { << gen, rev, round + 1 >> }
                                  /\ continues' = [continues EXCEPT ![ << gen, rev, round >> ] = Bump(@)]
                                  /\ cause' = "judge"
                                  /\ UNCHANGED << state, outcome, pauseBy, settles, wrongExam >>
  /\ UNCHANGED << gen, rev, holds, runAlive, runDied, obs, lastObs, accepted, card,
                  badPass, wrongAchieve, staleCard,
                  epoch, wseg, xtruth, exams, sentKeys, resent, byWorker >>

WorkerSubmit ==   \* only as an injected fault: the worker has no command that hands in a reading
  /\ Fault("worker-submit") /\ Examined /\ runAlive /\ state = "active"
  /\ exam' = [g |-> gen, r |-> rev, e |-> Place, v |-> "holds", old |-> FALSE] /\ byWorker' = TRUE
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied,
                  obs, lastObs, reserved, accepted, card, settles, continues, cause,
                  badPass, wrongAchieve, staleCard,
                  epoch, wseg, xtruth, batch, exams, sentKeys, resent, wrongExam >>

(* ---- the line of work ---- *)
HandOff ==   \* the run ends by handing the work on; the next session begins its own
  /\ runAlive /\ obs = None /\ seg < MaxSegs
  /\ seg' = seg + 1 /\ runAlive' = FALSE /\ runDied' = FALSE /\ lastObs' = None
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, obs, reserved, accepted, card,
                  settles, continues, cause, badPass, wrongAchieve, staleCard,
                  stray, strayCounted, twoLive >>
  /\ UNCHANGED xvars

StrayWake ==   \* the person speaks in a session that handed the work on
  /\ seg > 1 /\ ~stray /\ stray' = TRUE
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, cause, badPass, wrongAchieve,
                  staleCard, seg, strayCounted, twoLive >>
  /\ UNCHANGED xvars

StrayEnd ==   \* that run comes to its end: its check stands under no goal
  /\ stray /\ stray' = FALSE
  /\ IF Fault("stray-counts") /\ state = "active" /\ round < Budget
       THEN round' = round + 1 /\ strayCounted' = TRUE /\ cause' = "judge"
       ELSE UNCHANGED << round, strayCounted, cause >>
  /\ UNCHANGED << state, gen, rev, pauseBy, outcome, holds, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, badPass, wrongAchieve,
                  staleCard, seg, twoLive >>
  /\ UNCHANGED xvars

SetInTheNext ==   \* only as an injected fault: a goal kept by its session is not seen from the next one
  /\ Fault("by-session") /\ seg > 1 /\ Live
  /\ twoLive' = TRUE
  /\ UNCHANGED << state, gen, rev, round, pauseBy, outcome, holds, runAlive, runDied, obs, lastObs,
                  reserved, accepted, card, settles, continues, cause, badPass, wrongAchieve,
                  staleCard, seg, stray, strayCounted >>
  /\ UNCHANGED xvars

LineStep == HandOff \/ StrayWake \/ StrayEnd \/ SetInTheNext

Finished ==   \* the last goal of this bounded model has ended and no run is alive
  /\ state = "settled" /\ gen = MaxGen /\ ~runAlive
  /\ UNCHANGED vars

Step ==
  \/ Finished
  \/ AgentPropose \/ PersonConfirm \/ PersonEdit \/ PersonPause \/ PersonResume
  \/ PersonCancel \/ PersonSettleByExit \/ AgentPause
  \/ AgentSet \/ CreatorSet \/ CreatorCancel \/ Abort
  \/ Wake \/ Work \/ RunDie \/ StartObserve \/ PassIdle \/ ApplyObs \/ Replay \/ Deliver
  \/ ExaminerSubmit \/ WorkerSubmit

(* A step that a tool call of the agent caused and that changed the goal. *)
ByAgent ==
  /\ cause' = "agent"
  /\ \/ state' # state \/ gen' # gen \/ rev' # rev \/ round' # round
     \/ pauseBy' # pauseBy \/ outcome' # outcome

(* The one such step an assembly may let through: nobody attends, no goal  *)
(* is live, and a new goal starts. Every other one is recorded, whatever   *)
(* action took it.                                                         *)
AgentSetStep ==
  /\ AgentSets /\ ~Attended /\ ~Live
  /\ state' = "active" /\ gen' = gen + 1 /\ rev' = 0

Next == ((Step /\ UNCHANGED lvars) \/ LineStep)
        /\ agentStrayed' = (agentStrayed \/ (ByAgent /\ ~AgentSetStep))

Spec == Init /\ [][Next]_vars

(* ---- what must always hold ---- *)
TypeOK ==
  /\ state \in {"none", "active", "paused", "settled"}
  /\ gen \in 0..MaxGen /\ rev \in 0..MaxRev /\ round \in 0..(Budget + 1)
  /\ pauseBy \in {"none", "person", "judge", "budget"}
  /\ outcome \in {"none", "achieved", "exit", "unattainable", "cancelled", "aborted"}
  /\ cause \in {"init", "person", "judge", "creator", "agent"}
  /\ epoch \in 0..MaxEpoch /\ exams \in 0..(MaxExams + 1)
  /\ seg \in 1..MaxSegs /\ wseg \in 1..seg /\ (stray => seg > 1)

SettledOnce      == \A g \in 1..MaxGen : settles[g] <= 1                    \* G2
OutcomeMatches   == (state = "settled") <=> (outcome # "none")              \* G2
AchievedIsFresh  == ~wrongAchieve                                           \* G3
NoSilentPass     == ~badPass                                                \* G5
CountedOnce      == \A k \in Keys : continues[k] <= 1 /\ accepted[k] <= 1   \* G6
RoundsBounded    == round <= Budget                                         \* G7
BudgetAsks       == (Attended /\ outcome = "exit") => cause = "person"       \* G30
NoPauseUnattended == ~Attended => state # "paused"                          \* G8
PausedHasCause   == (state = "paused") <=> (pauseBy # "none")
NeverByAgent     == IF AgentSets THEN ~agentStrayed ELSE cause # "agent"    \* G9
CardIsCurrent    == ~staleCard                                              \* confirmation
ExamBeforeAchieve == ~wrongExam           \* achieved only on a fresh reading of the examiner
BatchOnce        == ~resent               \* one batch goes to the examiner once
ExamsBounded     == exams <= MaxExams     \* the examinations of the budget
OnlyExaminerReads == ~byWorker            \* the worker hands in no reading
OneLivePerLine   == ~twoLive              \* one live goal on a line of work
OnlyHeadCounts   == ~strayCounted         \* a round counts only where the work goes on
=====================================================================
