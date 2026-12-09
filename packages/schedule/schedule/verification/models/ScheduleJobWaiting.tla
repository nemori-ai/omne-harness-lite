------------------------- MODULE ScheduleJobWaiting -------------------------
(* One Job that cannot start yet, the dispatcher that keeps asking for it, and
   a cancel that races the dispatcher on the Job's revision.
   A start costs two commits: the intent, then what the executor answered. So a
   Job whose target is not ready is only looked at: a look reads the executor
   and commits nothing. A round tries the start once, after a look that said
   ready; the try fails only when the target changed in between.
   A commit that answers stale was not written: the cancel reads again. It
   answers unknown only when it does not know whether its commit landed. *)
EXTENDS Naturals
CONSTANTS MaxRounds, MaxFlips, MaxTries, Mutation

VARIABLES st,      \* the Job: "waiting", "blocked", "startPending", "running", "cancelled"
          expired, \* the wait limit passed and the Job was recorded blocked, once
          ready,   \* the target can take the Job now
          flips,   \* how many times the target changed
          rev,     \* the revision of the Job: every commit moves it
          round, looked, tried,
          wasted,  \* starts that ended where they began
          c, cRev, cTries, lost, answer
vars == <<st, expired, ready, flips, rev, round, looked, tried, wasted, c, cRev, cTries, lost, answer>>

Seeking == st \in {"waiting", "blocked"}

Init == /\ st = "waiting" /\ expired = FALSE /\ ready \in BOOLEAN /\ flips = 0 /\ rev = 0
        /\ round = 0 /\ looked = "none" /\ tried = FALSE /\ wasted = 0
        /\ c = "idle" /\ cRev = 0 /\ cTries = 0 /\ lost = FALSE /\ answer = "none"

NewRound == /\ round < MaxRounds /\ st # "startPending"
            /\ round' = round + 1 /\ looked' = "none" /\ tried' = FALSE
            /\ UNCHANGED <<st, expired, ready, flips, rev, wasted, c, cRev, cTries, lost, answer>>

Flip == /\ flips < MaxFlips /\ ready' = ~ready /\ flips' = flips + 1
        /\ UNCHANGED <<st, expired, rev, round, looked, tried, wasted, c, cRev, cTries, lost, answer>>

\* The limit on the wait passes: one commit, once.
Expire == /\ st = "waiting" /\ ~expired /\ st' = "blocked" /\ expired' = TRUE /\ rev' = rev + 1
          /\ UNCHANGED <<ready, flips, round, looked, tried, wasted, c, cRev, cTries, lost, answer>>

Look == /\ Seeking /\ looked = "none" /\ round > 0
        /\ looked' = IF ready THEN "ready" ELSE "busy"
        /\ UNCHANGED <<st, expired, ready, flips, rev, round, tried, wasted, c, cRev, cTries, lost, answer>>

Looked == \/ looked = "ready"
          \/ (Mutation = "blockedTriesUnlooked" /\ st = "blocked")
Once == ~tried \/ Mutation = "triesAgainInRound"

Intend == /\ Seeking /\ round > 0 /\ Looked /\ Once
          /\ st' = "startPending" /\ rev' = rev + 1 /\ tried' = TRUE
          /\ UNCHANGED <<expired, ready, flips, round, looked, wasted, c, cRev, cTries, lost, answer>>

Start == /\ st = "startPending" /\ rev' = rev + 1
         /\ IF ready THEN st' = "running" /\ UNCHANGED wasted
            ELSE st' = "blocked" /\ wasted' = wasted + 1
         /\ UNCHANGED <<expired, ready, flips, round, looked, tried, c, cRev, cTries, lost, answer>>

\* The cancel: read, then commit on the revision read.
CancelRead == /\ c = "idle" /\ answer = "none" /\ cRev' = rev /\ c' = "read"
              /\ UNCHANGED <<st, expired, ready, flips, rev, round, looked, tried, wasted, cTries, lost, answer>>

CancelLands == /\ c = "read" /\ cRev = rev /\ c' = "done"
               /\ IF Seeking THEN st' = "cancelled" /\ rev' = rev + 1 /\ answer' = "changed"
                  ELSE UNCHANGED <<st, rev>> /\ answer' = "unchanged"
               /\ UNCHANGED <<expired, ready, flips, round, looked, tried, wasted, cRev, cTries, lost>>

CancelStale == /\ c = "read" /\ cRev # rev /\ cTries' = cTries + 1
               /\ IF cTries + 1 < MaxTries THEN c' = "idle" /\ UNCHANGED answer
                  ELSE /\ c' = "done"
                       /\ answer' = IF Mutation = "staleIsUnknown" THEN "unknown" ELSE "unavailable"
               /\ UNCHANGED <<st, expired, ready, flips, rev, round, looked, tried, wasted, cRev, lost>>

\* The commit was sent and its outcome is not known.
CancelLost == /\ c = "read" /\ cRev = rev /\ c' = "done" /\ lost' = TRUE /\ answer' = "unknown"
              /\ \/ UNCHANGED <<st, rev>>
                 \/ Seeking /\ st' = "cancelled" /\ rev' = rev + 1
              /\ UNCHANGED <<expired, ready, flips, round, looked, tried, wasted, cRev, cTries>>

Next == NewRound \/ Flip \/ Expire \/ Look \/ Intend \/ Start
        \/ CancelRead \/ CancelLands \/ CancelStale \/ CancelLost
Spec == Init /\ [][Next]_vars

TypeOK == /\ st \in {"waiting", "blocked", "startPending", "running", "cancelled"}
          /\ looked \in {"none", "ready", "busy"}
          /\ answer \in {"none", "changed", "unchanged", "unavailable", "unknown"}
\* A start ends where it began only when the target changed between the look and the start.
WastedNeedsAChange == wasted <= flips
\* What the dispatcher commits for a Job that never starts does not grow with the rounds.
CommitsBounded == st # "running" => rev <= 2 + 2 * MaxFlips + 1
\* Unknown is said only of a commit whose outcome is not known.
UnknownOnlyWhenLost == answer = "unknown" => lost

NeverWasted == wasted = 0
NeverUnavailable == answer # "unavailable"
=============================================================================
