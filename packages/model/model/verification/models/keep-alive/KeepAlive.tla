---------------------------- MODULE KeepAlive ----------------------------
(* One chain of requests and the timer that keeps its cached prefix from expiring. The upstream
   entry of the chain lives Ttl ticks from the START of the last request that read or wrote it,
   not from the end of the response. So the timer runs from the start of each request: a
   response longer than the lifetime would otherwise end with its own prefix already dead. A
   keep-alive request reads the prefix and so renews it. A keep-alive that arrives after the
   entry died would write the whole prefix again at the write price: that is the one thing the
   timer must never do.

   The timer may fire late (the process slept). Bugs names one defect at a time; each bad-*.cfg
   must end in a violation. *)
EXTENDS Naturals

CONSTANTS
  Ttl,      \* lifetime of the entry, in ticks
  Margin,   \* the timer is set this many ticks before the entry would die
  Budget,   \* keep-alive requests allowed between two real requests
  MaxLate,  \* how many ticks late the timer may fire
  MaxTime,
  Bugs

Bug(b) == b \in Bugs
Off == 999

VARIABLES
  mode,      \* busy | waiting | idle | closed
  gen,       \* the request the chain sent last: its number
  exp,       \* upstream: when the entry of request gen dies
  touched,   \* sender: when the last request to the upstream started
  timer,     \* sender: when the next keep-alive is due, or Off
  timerGen,  \* the request the armed timer was set for
  pings,     \* keep-alive requests since the last real request
  wrote,     \* keep-alive requests that found the entry dead
  stray,     \* keep-alive requests sent while busy, for an old request, or after closing
  coldBack,  \* real requests that found the entry dead while the timer was still armed
  began,     \* when the request in flight began
  now

vars == <<mode, gen, exp, touched, timer, timerGen, pings, wrote, stray, coldBack, began, now>>

TypeOK ==
  /\ mode \in {"busy", "waiting", "idle", "closed"}
  /\ now \in 0..MaxTime
  /\ pings \in 0..(Budget + 1)

(* A real request starts: the next model call of a run, or the first one of the next run. *)
Begin ==
  /\ mode \in {"waiting", "idle"}
  /\ mode' = "busy"
  /\ gen' = gen + 1
  /\ coldBack' = IF timer # Off /\ now >= exp THEN coldBack + 1 ELSE coldBack
  /\ exp' = now + Ttl
  /\ touched' = now
  /\ pings' = 0
  /\ began' = now
  /\ timer' = now + Ttl - Margin
  /\ timerGen' = IF Bug("stale-target") THEN timerGen ELSE gen + 1
  /\ UNCHANGED <<wrote, stray, now>>

(* The request ends, one tick after it began at the earliest. The chain waits inside its run,
   or the run is over. The timer keeps running from the last start. *)
Finish ==
  /\ mode = "busy"
  /\ now > began
  /\ \E next \in {"waiting", "idle"} : mode' = next
  /\ UNCHANGED <<gen, exp, touched, timer, timerGen, pings, wrote, stray, coldBack, began, now>>

Due == timer # Off /\ now >= timer

(* The entry is still alive by the sender's own record, with a tick to spare. *)
Safe == now + 1 < touched + Ttl

Fire ==
  /\ Due
  /\ LET right == mode # "closed" /\ timerGen = gen
         may == right /\ pings < Budget /\ Safe
         forced == \/ Bug("no-late-guard") /\ right /\ pings < Budget
                   \/ Bug("no-budget") /\ right /\ Safe
                   \/ Bug("stale-target") /\ mode # "closed"
                   \/ Bug("ping-after-close") /\ mode = "closed"
     IN IF may \/ forced
        THEN /\ wrote' = IF now >= exp THEN wrote + 1 ELSE wrote
             /\ stray' = IF right THEN stray ELSE stray + 1
             /\ exp' = now + Ttl
             /\ touched' = now
             /\ pings' = IF pings <= Budget THEN pings + 1 ELSE pings
             /\ timer' = now + Ttl - Margin
        ELSE /\ timer' = Off
             /\ UNCHANGED <<exp, touched, pings, wrote, stray>>
  /\ UNCHANGED <<mode, gen, timerGen, coldBack, began, now>>

Close ==
  /\ mode \in {"waiting", "idle"}
  /\ mode' = "closed"
  /\ timer' = IF Bug("ping-after-close") THEN timer ELSE Off
  /\ UNCHANGED <<gen, exp, touched, timerGen, pings, wrote, stray, coldBack, began, now>>

Tick ==
  /\ now < MaxTime
  \* An armed timer fires at most MaxLate ticks after it is due.
  /\ timer = Off \/ now < timer + MaxLate
  /\ now' = now + 1
  /\ UNCHANGED <<mode, gen, exp, touched, timer, timerGen, pings, wrote, stray, coldBack, began>>

Init ==
  /\ mode = "idle"
  /\ gen = 0
  /\ exp = 0
  /\ touched = 0
  /\ timer = Off
  /\ timerGen = 0
  /\ pings = 0
  /\ wrote = 0
  /\ stray = 0
  /\ coldBack = 0
  /\ began = 0
  /\ now = 0

Next == Begin \/ Finish \/ Fire \/ Close \/ Tick

Spec == Init /\ [][Next]_vars

(* A keep-alive never pays the write price. *)
NeverWrites == wrote = 0

(* A keep-alive goes out only for the request the chain sent last, and never after closing. *)
NeverStray == stray = 0

(* The spend on keep-alive between two real requests has a fixed ceiling. *)
WithinBudget == pings <= Budget

(* While the timer is armed, the next real request finds the entry alive. *)
ArmedMeansAlive == coldBack = 0

=============================================================================
