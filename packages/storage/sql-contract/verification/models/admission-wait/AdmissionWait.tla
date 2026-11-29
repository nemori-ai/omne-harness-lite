---------------------------- MODULE AdmissionWait ----------------------------
(* One admission point of the SQLite provider with its bounded waiting list.  *)
(* A request needs one place of its share, one place of its domain, one       *)
(* global place and some bytes. A share is the party the request is for; the  *)
(* flow of a request is its domain together with its share.                   *)
(* A request is idle, waits, holds a reservation, or has left. The waiters of *)
(* one flow are served in arrival order and the flows take turns. A full list *)
(* makes room for a request of a short flow by sending away the newest waiter *)
(* of the longest one. Every step that changes what is held or who waits ends *)
(* with a scan (sqlite-provider src/waiting.ts `scan`).                       *)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Req,        \* the requests, each arrives at most once
          Dom,        \* Req -> domain
          Share,      \* Req -> share
          Weight,     \* Req -> bytes it reserves
          ShareCap,   \* share -> places of one flow of that share
          PerDomain,  \* places per domain; also the waiters per domain
          Global,     \* global places; also the waiters in all
          Bytes,      \* global bytes
          Deadline,   \* ticks a waiter may wait
          Jump,       \* negative control: a new request takes free room before the waiters
          NoRescan,   \* negative control: expiry and abort do not scan
          WakeAll,    \* negative control: a scan grants every waiter
          Fifo,       \* negative control: one arrival order for all flows, no turns
          NoPushOut   \* negative control: a full list refuses the newcomer, whoever fills the list

VARIABLES phase,        \* Req -> "idle" | "waiting" | "held" | "left"
          queue,        \* the waiters, in arrival order
          ring,         \* the flows that have a waiter, in the order of their turns
          age,          \* Req -> ticks waited
          overtaken,    \* a grant went past a waiter whose turn it was
          passedD,      \* flow -> grants to other flows of its domain while it could take a place of its share
          passedG,      \* flow -> grants to other flows while only a global resource kept it waiting
          lightRefused  \* a request was refused or sent away although its flow was not among the longest

vars == <<phase, queue, ring, age, overtaken, passedD, passedG, lightRefused>>

(* The values the configurations bind (TLC configurations take no function literals). *)
MCReq == {"a", "b", "c", "d"}
MCDom == [r \in MCReq |-> CASE r \in {"a", "b"} -> "d1" [] r = "c" -> "d2" [] OTHER -> "d3"]
MCShare == [r \in MCReq |-> "own"]
MCWeight == [r \in MCReq |-> IF r = "c" THEN 2 ELSE 1]
MCShareCap == [s \in {"own"} |-> 1]

(* One domain that two shares use: A sends many requests, B sends two. *)
MCFairReq == {"a1", "a2", "a3", "a4", "a5", "b1", "b2"}
MCFairDom == [r \in MCFairReq |-> "d1"]
MCFairShare == [r \in MCFairReq |-> IF r \in {"b1", "b2"} THEN "B" ELSE "A"]
MCFairWeight == [r \in MCFairReq |-> 1]
MCFairShareCap == [s \in {"A", "B"} |-> IF s = "B" THEN 1 ELSE 3]

None == "none"

(* The configuration relations make every request fit an empty point (SPEC 准入等待 rule 1). *)
ASSUME /\ \A r \in Req : Weight[r] <= Bytes
       /\ \A r \in Req : ShareCap[Share[r]] >= 1 /\ ShareCap[Share[r]] <= PerDomain
       /\ None \notin Req

Flow(r) == <<Dom[r], Share[r]>>
Flows == {Flow(r) : r \in Req}
FlowsOf(d) == {f \in Flows : f[1] = d}

Held == {r \in Req : phase[r] = "held"}
DomCount(d, h) == Cardinality({x \in h : Dom[x] = d})
FlowCount(f, h) == Cardinality({x \in h : Flow(x) = f})
RECURSIVE SumW(_)
SumW(s) == IF s = {} THEN 0 ELSE LET x == CHOOSE y \in s : TRUE IN Weight[x] + SumW(s \ {x})

ShareFull(f, h) == FlowCount(f, h) >= ShareCap[f[2]]
DomFull(d, h) == DomCount(d, h) >= PerDomain
OwnBlocked(r, h) == ShareFull(Flow(r), h) \/ DomFull(Dom[r], h)
Fits(r, h) == ~OwnBlocked(r, h) /\ Cardinality(h) < Global /\ SumW(h) + Weight[r] <= Bytes

Remove(s, gone) == SelectSeq(s, LAMBDA x : x \notin gone)
InQueue(s) == {s[i] : i \in 1..Len(s)}
WaitingIn(d, s) == Cardinality({x \in InQueue(s) : Dom[x] = d})
Waiters(f, s) == Cardinality({x \in InQueue(s) : Flow(x) = f})
HasWaiter(f, s) == Waiters(f, s) > 0
HeadOf(f, s) == s[CHOOSE i \in 1..Len(s) : Flow(s[i]) = f /\ \A j \in 1..(i - 1) : Flow(s[j]) # f]
NewestOf(f, s) == s[CHOOSE i \in 1..Len(s) : Flow(s[i]) = f /\ \A j \in (i + 1)..Len(s) : Flow(s[j]) # f]
MaxOf(S) == CHOOSE x \in S : \A y \in S : y <= x

(* The flow whose turn it is gets the next place: the first flow in the order *)
(* of turns whose oldest waiter fits. A flow that its own share or domain     *)
(* blocks is passed; a flow that a global resource blocks keeps its turn, and *)
(* nobody behind it is served.                                                *)
RECURSIVE Pick(_, _, _)
Pick(rs, s, h) ==
  IF rs = <<>> THEN None
  ELSE LET x == HeadOf(Head(rs), s) IN
       IF Fits(x, h) THEN x
       ELSE IF OwnBlocked(x, h) THEN Pick(Tail(rs), s, h)
       ELSE None

(* The negative control: the oldest waiter that fits, whatever its flow. *)
RECURSIVE PickFifo(_, _)
PickFifo(s, h) ==
  IF s = <<>> THEN None
  ELSE LET x == Head(s) IN
       IF Fits(x, h) THEN x
       ELSE IF OwnBlocked(x, h) THEN PickFifo(Tail(s), h)
       ELSE None

(* A flow that was served goes to the end of the turns, or leaves them with its last waiter. *)
Turned(rs, f, s) ==
  LET rest == SelectSeq(rs, LAMBDA g : g # f)
  IN IF HasWaiter(f, s) THEN Append(rest, f) ELSE rest

(* The scan: serve one waiter at a time until nobody whose turn it is fits. *)
RECURSIVE Grants(_, _, _)
Grants(rs, s, h) ==
  LET x == IF Fifo THEN PickFifo(s, h) ELSE Pick(rs, s, h) IN
  IF x = None THEN <<>>
  ELSE LET rest == Remove(s, {x})
       IN <<x>> \o Grants(Turned(rs, Flow(x), rest), rest, h \cup {x})

RECURSIVE TurnsAfter(_, _, _)
TurnsAfter(rs, s, g) ==
  IF g = <<>> THEN rs
  ELSE LET rest == Remove(s, {Head(g)})
       IN TurnsAfter(Turned(rs, Flow(Head(g)), rest), rest, Tail(g))

(* The part of the grants of a step that came after the last grant to a flow. *)
AfterLast(g, f) ==
  LET own == {i \in 1..Len(g) : Flow(g[i]) = f}
  IN IF own = {} THEN g ELSE SubSeq(g, MaxOf(own) + 1, Len(g))
Others(g, f) == Cardinality({i \in 1..Len(g) : Flow(g[i]) # f})
OthersOfDomain(g, f) == Cardinality({i \in 1..Len(g) : Flow(g[i]) # f /\ Dom[g[i]] = f[1]})
GrantedTo(g, f) == \E i \in 1..Len(g) : Flow(g[i]) = f

(* Finish a step whose phase map is p, whose waiters are s and whose turns are rs. *)
Settle(p, s, rs) ==
  LET h == {r \in Req : p[r] = "held"}
      g == IF WakeAll THEN s ELSE Grants(rs, s, h)
      gs == InQueue(g)
      left == Remove(s, gs)
      h2 == h \cup gs
      base(counter, f) == IF GrantedTo(g, f) THEN 0 ELSE counter[f]
  IN /\ phase' = [r \in Req |-> IF r \in gs THEN "held" ELSE p[r]]
     /\ queue' = left
     /\ ring' = IF WakeAll THEN <<>> ELSE TurnsAfter(rs, s, g)
     /\ overtaken' = (overtaken \/
          \E i, j \in 1..Len(s) : i < j /\ Flow(s[i]) = Flow(s[j]) /\ s[j] \in gs /\ s[i] \notin gs)
     /\ passedD' = [f \in Flows |->
          IF ~HasWaiter(f, left) \/ ShareFull(f, h2) THEN 0
          ELSE base(passedD, f) + OthersOfDomain(AfterLast(g, f), f)]
     /\ passedG' = [f \in Flows |->
          IF ~HasWaiter(f, left) \/ ShareFull(f, h2) \/ DomFull(f[1], h2) THEN 0
          ELSE base(passedG, f) + Others(AfterLast(g, f), f)]

Joined(rs, f) == IF \E i \in 1..Len(rs) : rs[i] = f THEN rs ELSE Append(rs, f)
Parted(rs, f, s) == IF HasWaiter(f, s) THEN rs ELSE SelectSeq(rs, LAMBDA g : g # f)

Init == /\ phase = [r \in Req |-> "idle"]
        /\ queue = <<>>
        /\ ring = <<>>
        /\ age = [r \in Req |-> 0]
        /\ overtaken = FALSE
        /\ passedD = [f \in Flows |-> 0]
        /\ passedG = [f \in Flows |-> 0]
        /\ lightRefused = FALSE

Refuse(r, light) ==
  /\ phase' = [phase EXCEPT ![r] = "left"]
  /\ lightRefused' = (lightRefused \/ light)
  /\ UNCHANGED <<queue, ring, overtaken, passedD, passedG>>

(* The list is full for r: of its domain when the domain has its waiters, else in all. *)
(* It makes room only when the flow of r stays no longer than the flow that gives way.  *)
ArriveFull(r) ==
  LET f == Flow(r)
      scope == IF WaitingIn(Dom[r], queue) >= PerDomain
               THEN {g \in FlowsOf(Dom[r]) : HasWaiter(g, queue)}
               ELSE {g \in Flows : HasWaiter(g, queue)}
      longest == MaxOf({Waiters(g, queue) : g \in scope})
      light == Waiters(f, queue) + 2 <= longest
  IN IF light /\ ~NoPushOut
     THEN \E v \in scope :
            /\ Waiters(v, queue) = longest
            /\ LET gone == NewestOf(v, queue)
                   s == Append(Remove(queue, {gone}), r)
               IN /\ Settle([phase EXCEPT ![gone] = "left", ![r] = "waiting"], s, Joined(ring, f))
                  /\ lightRefused' = lightRefused
     ELSE Refuse(r, light)

Arrive(r) ==
  /\ phase[r] = "idle"
  /\ age' = age
  /\ IF WaitingIn(Dom[r], queue) >= PerDomain \/ Len(queue) >= Global
     THEN ArriveFull(r)
     ELSE IF Jump /\ Fits(r, Held)
     THEN /\ phase' = [phase EXCEPT ![r] = "held"]
          /\ overtaken' = (overtaken \/ \E i \in 1..Len(queue) : ~OwnBlocked(queue[i], Held \cup {r}))
          /\ UNCHANGED <<queue, ring, passedD, passedG, lightRefused>>
     ELSE /\ Settle([phase EXCEPT ![r] = "waiting"], Append(queue, r), Joined(ring, Flow(r)))
          /\ lightRefused' = lightRefused

Release(r) ==
  /\ phase[r] = "held"
  /\ Settle([phase EXCEPT ![r] = "left"], queue, ring)
  /\ UNCHANGED <<age, lightRefused>>

Leave(r) ==   \* expiry at the deadline, or an abort at any time, while waiting
  /\ phase[r] = "waiting"
  /\ LET s == Remove(queue, {r})
         rs == Parted(ring, Flow(r), s)
     IN IF NoRescan
        THEN /\ phase' = [phase EXCEPT ![r] = "left"]
             /\ queue' = s
             /\ ring' = rs
             /\ UNCHANGED <<overtaken, passedD, passedG>>
        ELSE Settle([phase EXCEPT ![r] = "left"], s, rs)
  /\ UNCHANGED <<age, lightRefused>>

Tick ==       \* time passes only while no waiter is at its deadline
  /\ queue # <<>>
  /\ \A r \in InQueue(queue) : age[r] < Deadline
  /\ age' = [r \in Req |-> IF r \in InQueue(queue) THEN age[r] + 1 ELSE age[r]]
  /\ UNCHANGED <<phase, queue, ring, overtaken, passedD, passedG, lightRefused>>

Next == \/ \E r \in Req : Arrive(r) \/ Release(r) \/ Leave(r)
        \/ Tick

Spec == Init /\ [][Next]_vars

TypeOK == /\ phase \in [Req -> {"idle", "waiting", "held", "left"}]
          /\ \A r \in Req : (phase[r] = "waiting") <=> (r \in InQueue(queue))
          /\ {ring[i] : i \in 1..Len(ring)} = {f \in Flows : HasWaiter(f, queue)}
          /\ \A i, j \in 1..Len(ring) : ring[i] = ring[j] => i = j

Bounded == /\ Len(queue) <= Global
           /\ \A r \in Req : WaitingIn(Dom[r], queue) <= PerDomain
DeadlineKept == \A r \in InQueue(queue) : age[r] <= Deadline
WithinCapacity == /\ Cardinality(Held) <= Global
                  /\ SumW(Held) <= Bytes
                  /\ \A r \in Req : DomCount(Dom[r], Held) <= PerDomain
                  /\ \A f \in Flows : FlowCount(f, Held) <= ShareCap[f[2]]
NoOvertake == ~overtaken
NoIdleFit == Grants(ring, queue, Held) = <<>>
NothingSentWhileWaiting == \A r \in InQueue(queue) : phase[r] # "held"
(* A flow that waits is served after at most one grant to each other flow that     *)
(* competes with it: the flows of its domain while its domain is full, all flows   *)
(* while only a global resource keeps it waiting.                                  *)
FairTurn == \A f \in Flows : /\ passedD[f] <= Cardinality(FlowsOf(f[1])) - 1
                             /\ passedG[f] <= Cardinality(Flows) - 1
(* A request is refused by a full list, or sent away from it, only when its flow   *)
(* has as many waiters as the longest flow there, or one fewer.                    *)
LightKept == ~lightRefused
=============================================================================
