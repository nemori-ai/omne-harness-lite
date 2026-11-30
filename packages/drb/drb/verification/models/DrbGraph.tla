---- MODULE DrbGraph ----
(* DRBs whose members may be other DRBs, sessions that select one resource,
   and subscriptions that follow what the selection reaches. Adding a member
   must keep the graph acyclic even when two adjustments race; releasing or
   deleting a DRB must not change any other DRB's life. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Drbs, Sessions,
          AtomicAdd,   \* the acyclicity check and the write are one step
          Cascade,     \* release also releases members (broken variant)
          Prune        \* losing reachability ends the session's subscriptions

VARIABLES edges, life, pend, sel, subs, bad

vars == <<edges, life, pend, sel, subs, bad>>
None == "none"

Succ(d, E) == {m \in Drbs : <<d, m>> \in E}
RECURSIVE Iter(_, _, _)
Iter(S, E, k) == IF k = 0 THEN S ELSE Iter(S \cup UNION {Succ(x, E) : x \in S}, E, k - 1)
ReachStar(d, E) == IF d = None THEN {} ELSE Iter({d}, E, Cardinality(Drbs))
ReachPlus(d, E) == Iter(Succ(d, E), E, Cardinality(Drbs))
(* What a selection reaches: nothing through a DRB that is no longer open. *)
OpenEdges(E, L) == {e \in E : L[e[1]] = "open"}
UseReach(d, E, L) == IF d = None THEN {} ELSE IF L[d] # "open" THEN {} ELSE ReachStar(d, OpenEdges(E, L))

Init ==
  /\ edges = {} /\ pend = {}
  /\ life = [d \in Drbs |-> "open"]
  /\ sel = [s \in Sessions |-> None]
  /\ subs = [s \in Sessions |-> {}]
  /\ bad = [cascaded |-> FALSE]

PruneSubs(E, S, L) == [s \in Sessions |->
  {x \in subs[s] : L[x] = "open"} \cap (IF Prune THEN UseReach(S[s], E, L) ELSE Drbs)]

CanAdd(p, m) == p # m /\ life[p] = "open" /\ <<p, m>> \notin edges /\ p \notin ReachStar(m, edges)

Add(p, m) ==
  /\ AtomicAdd /\ CanAdd(p, m)
  /\ edges' = edges \cup {<<p, m>>}
  /\ UNCHANGED <<life, pend, sel, subs, bad>>

(* Broken variant: check against a snapshot, write later without re-checking. *)
CheckAdd(p, m) ==
  /\ ~AtomicAdd /\ CanAdd(p, m) /\ <<p, m>> \notin pend
  /\ pend' = pend \cup {<<p, m>>}
  /\ UNCHANGED <<edges, life, sel, subs, bad>>
CommitAdd(p, m) ==
  /\ <<p, m>> \in pend
  /\ pend' = pend \ {<<p, m>>}
  /\ edges' = edges \cup {<<p, m>>}
  /\ UNCHANGED <<life, sel, subs, bad>>

Remove(p, m) ==
  /\ <<p, m>> \in edges /\ life[p] = "open"
  /\ edges' = edges \ {<<p, m>>}
  /\ subs' = PruneSubs(edges', sel, life)
  /\ UNCHANGED <<life, pend, sel, bad>>

Select(s, d) ==
  /\ IF d = None THEN TRUE ELSE life[d] = "open"
  /\ sel' = [sel EXCEPT ![s] = d]
  /\ subs' = PruneSubs(edges, sel', life)
  /\ UNCHANGED <<edges, life, pend, bad>>

Subscribe(s, d) ==
  /\ life[d] = "open" /\ d \in UseReach(sel[s], edges, life) /\ d \notin subs[s]
  /\ subs' = [subs EXCEPT ![s] = @ \cup {d}]
  /\ UNCHANGED <<edges, life, pend, sel, bad>>

Release(d) ==
  /\ life[d] = "open"
  /\ LET hit == IF Cascade THEN ReachStar(d, edges) ELSE {d}
     IN /\ life' = [x \in Drbs |-> IF x \in hit /\ life[x] = "open" THEN "released" ELSE life[x]]
        /\ bad' = [bad EXCEPT !.cascaded = @ \/ hit # {d}]
  /\ subs' = PruneSubs(edges, sel, life')
  /\ UNCHANGED <<edges, pend, sel>>

(* Deleting removes the DRB's own definition, so its outgoing edges go;
   edges that point at it stay and read as "not found" to the parents. *)
Delete(d) ==
  /\ life[d] # "deleted"
  /\ life' = [life EXCEPT ![d] = "deleted"]
  /\ edges' = {e \in edges : e[1] # d}
  /\ subs' = PruneSubs(edges', sel, life')
  /\ UNCHANGED <<pend, sel, bad>>

Next ==
  \/ \E p, m \in Drbs : Add(p, m) \/ CheckAdd(p, m) \/ CommitAdd(p, m) \/ Remove(p, m)
  \/ \E s \in Sessions, d \in Drbs \cup {None} : Select(s, d)
  \/ \E s \in Sessions, d \in Drbs : Subscribe(s, d)
  \/ \E d \in Drbs : Release(d) \/ Delete(d)

Spec == Init /\ [][Next]_vars

(* ---- Properties ---- *)
Acyclic == \A d \in Drbs : d \notin ReachPlus(d, edges)
NoCascade == ~bad.cascaded
SubscriptionsFollowSelection == \A s \in Sessions : subs[s] \subseteq UseReach(sel[s], edges, life)
NoSubscriptionToClosed == \A s \in Sessions : \A d \in subs[s] : life[d] = "open"
====
