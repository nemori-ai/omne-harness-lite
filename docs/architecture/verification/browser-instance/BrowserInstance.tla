--------------------------- MODULE BrowserInstance ---------------------------
(* One tenant's browser instance on the process that holds the tenant unit: the host process,
   the machine-wide process lease, tabs owned by session scopes, one element reference, and the
   seat tripwire. Each rule can be switched off to show which property it carries. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Scopes, Tabs, TabCap, MaxDoc,
          SingleFlight, LeaseFirst, LeaseReturned, OwnerChecked, RefChecked,
          ReleaseClosesTabs, IdleGuarded, TripSticks, TripStopsStart

Nobody == "nobody"
NoRef == [tab |-> "none", doc |-> 0, present |-> FALSE]

VARIABLES proc, live, lease, tripped, scope, owner, pending, used, doc, ref, busy, crashes, bad
vars == <<proc, live, lease, tripped, scope, owner, pending, used, doc, ref, busy, crashes, bad>>

Open(t) == owner[t] # Nobody
Asked(t) == pending[t] # Nobody
Held == {t \in Tabs : Open(t)} \cup {t \in Tabs : Asked(t)}

Init ==
  /\ proc = "none" /\ live = 0 /\ lease = "none" /\ tripped = FALSE
  /\ scope = [s \in Scopes |-> "open"]
  /\ owner = [t \in Tabs |-> Nobody] /\ pending = [t \in Tabs |-> Nobody]
  /\ used = [t \in Tabs |-> FALSE] /\ doc = [t \in Tabs |-> 0]
  /\ ref = NoRef /\ busy = [t \in Tabs |-> FALSE] /\ crashes = 1 /\ bad = {}

(* The first open of a scope finds no host process. One start serves every caller that arrives
   while it runs. The machine-wide lease is taken before the process exists. *)
Begin(s) ==
  /\ scope[s] = "open"
  /\ IF TripSticks THEN ~tripped ELSE TRUE
  /\ bad' = IF tripped THEN bad \cup {"start-after-trip"} ELSE bad
  /\ \/ /\ proc = "none"
        /\ IF LeaseFirst
             THEN proc' = "leasing" /\ live' = live
             ELSE proc' = "starting" /\ live' = live + 1
     \/ /\ ~SingleFlight /\ proc = "starting"
        /\ proc' = "starting" /\ live' = live + 1
  /\ UNCHANGED <<lease, tripped, scope, owner, pending, used, doc, ref, busy, crashes>>

Granted ==
  /\ proc = "leasing"
  /\ lease' = "held" /\ live' = live + 1 /\ proc' = "starting"
  /\ UNCHANGED <<tripped, scope, owner, pending, used, doc, ref, busy, crashes, bad>>

Full ==
  /\ proc = "leasing" /\ proc' = "none"
  /\ UNCHANGED <<live, lease, tripped, scope, owner, pending, used, doc, ref, busy, crashes, bad>>

Ready ==
  /\ proc = "starting" /\ proc' = "up"
  /\ lease' = IF LeaseFirst THEN lease ELSE "held"
  /\ UNCHANGED <<live, tripped, scope, owner, pending, used, doc, ref, busy, crashes, bad>>

(* The host process is gone: it crashed, the holder let go of the tenant unit, or the tripwire
   stopped it. Every tab goes with it. *)
Gone ==
  /\ live' = live - 1 /\ proc' = "ending"
  /\ owner' = [t \in Tabs |-> Nobody] /\ pending' = [t \in Tabs |-> Nobody]
  /\ busy' = [t \in Tabs |-> FALSE]

Die ==
  /\ proc \in {"starting", "up"} /\ crashes > 0 /\ crashes' = crashes - 1
  /\ Gone
  /\ UNCHANGED <<lease, tripped, scope, used, doc, ref, bad>>

(* The seat was touched, by this instance or by another tenant's instance on the same machine.
   The fact is machine-wide, so it can arrive in any phase of this instance. *)
Trip ==
  /\ ~tripped /\ tripped' = TRUE
  /\ IF proc = "up" \/ (proc = "starting" /\ TripStopsStart)
       THEN Gone
       ELSE /\ proc' = IF proc = "leasing" /\ TripStopsStart THEN "none" ELSE proc
            /\ UNCHANGED <<live, owner, pending, busy>>
  /\ UNCHANGED <<lease, scope, used, doc, ref, crashes, bad>>

IdleStop ==
  /\ proc = "up" /\ \A t \in Tabs : ~Open(t)
  /\ IF IdleGuarded THEN \A t \in Tabs : ~Asked(t) ELSE TRUE
  /\ bad' = IF \E t \in Tabs : Asked(t) THEN bad \cup {"idle-cut"} ELSE bad
  /\ Gone
  /\ UNCHANGED <<lease, tripped, scope, used, doc, ref, crashes>>

Ended ==
  /\ proc = "ending" /\ proc' = "none"
  /\ lease' = IF LeaseReturned THEN "none" ELSE lease
  /\ UNCHANGED <<live, tripped, scope, owner, pending, used, doc, ref, busy, crashes, bad>>

(* A tab id is used once. The cap counts tabs that are open and opens that were accepted. *)
OpenAsk(s, t) ==
  /\ proc = "up" /\ scope[s] = "open" /\ ~tripped
  /\ ~used[t] /\ Cardinality(Held) < TabCap
  /\ pending' = [pending EXCEPT ![t] = s] /\ used' = [used EXCEPT ![t] = TRUE]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, owner, doc, ref, busy, crashes, bad>>

OpenDone(t) ==
  /\ proc = "up" /\ Asked(t)
  /\ owner' = [owner EXCEPT ![t] = IF scope[pending[t]] = "open" THEN pending[t] ELSE Nobody]
  /\ pending' = [pending EXCEPT ![t] = Nobody]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, used, doc, ref, busy, crashes, bad>>

(* The page goes to another document, or the node behind the reference is replaced. *)
Navigate(t) ==
  /\ Open(t) /\ doc[t] < MaxDoc /\ doc' = [doc EXCEPT ![t] = doc[t] + 1]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, owner, pending, used, ref, busy, crashes, bad>>

Replace ==
  /\ ref # NoRef /\ ref.present /\ ref' = [ref EXCEPT !.present = FALSE]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, owner, pending, used, doc, busy, crashes, bad>>

Find(s, t) ==
  /\ proc = "up" /\ scope[s] = "open" /\ ~tripped /\ owner[t] = s /\ ~busy[t]
  /\ ref' = [tab |-> t, doc |-> doc[t], present |-> TRUE]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, owner, pending, used, doc, busy, crashes, bad>>

RefLive(t) == ref.tab = t /\ ref.doc = doc[t] /\ ref.present

(* One operation at a time on a tab. The scope that asks must own the tab, and the reference
   must still name a node of the tab's current document. *)
ActStart(s, t) ==
  /\ proc = "up" /\ scope[s] = "open" /\ ~tripped /\ Open(t) /\ ~busy[t] /\ ref.tab = t
  /\ IF OwnerChecked THEN owner[t] = s ELSE TRUE
  /\ IF RefChecked THEN RefLive(t) ELSE TRUE
  /\ busy' = [busy EXCEPT ![t] = TRUE]
  /\ bad' = bad \cup (IF owner[t] # s THEN {"foreign"} ELSE {}) \cup (IF RefLive(t) THEN {} ELSE {"stale"})
  /\ UNCHANGED <<proc, live, lease, tripped, scope, owner, pending, used, doc, ref, crashes>>

ActEnd(t) ==
  /\ busy[t] /\ busy' = [busy EXCEPT ![t] = FALSE]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, owner, pending, used, doc, ref, crashes, bad>>

CloseTab(s, t) ==
  /\ proc = "up" /\ owner[t] = s /\ ~busy[t]
  /\ owner' = [owner EXCEPT ![t] = Nobody]
  /\ UNCHANGED <<proc, live, lease, tripped, scope, pending, used, doc, ref, busy, crashes, bad>>

(* The session's scope is released: its tabs close, even one with an operation in flight. *)
ReleaseScope(s) ==
  /\ scope[s] = "open" /\ scope' = [scope EXCEPT ![s] = "released"]
  /\ IF ReleaseClosesTabs
       THEN /\ owner' = [t \in Tabs |-> IF owner[t] = s THEN Nobody ELSE owner[t]]
            /\ busy' = [t \in Tabs |-> IF owner[t] = s THEN FALSE ELSE busy[t]]
       ELSE UNCHANGED <<owner, busy>>
  /\ UNCHANGED <<proc, live, lease, tripped, pending, used, doc, ref, crashes, bad>>

Next ==
  \/ \E s \in Scopes : Begin(s) \/ ReleaseScope(s)
  \/ \E s \in Scopes, t \in Tabs : OpenAsk(s, t) \/ Find(s, t) \/ ActStart(s, t) \/ CloseTab(s, t)
  \/ \E t \in Tabs : OpenDone(t) \/ Navigate(t) \/ ActEnd(t)
  \/ Granted \/ Full \/ Ready \/ Die \/ Trip \/ IdleStop \/ Ended \/ Replace

Spec == Init /\ [][Next]_vars /\ WF_vars(Granted \/ Full) /\ WF_vars(Ready) /\ WF_vars(Ended)

OneProcess == live <= 1
LeaseCovers == live > 0 => lease = "held"
NothingLeft == proc = "none" => live = 0 /\ lease = "none"
TabsNeedProcess == (\E t \in Tabs : Open(t)) => proc = "up"
ReleasedHasNoTabs == \A t \in Tabs : Open(t) => scope[owner[t]] = "open"
CapHeld == Cardinality({t \in Tabs : Open(t)}) <= TabCap
BusyNeedsTab == \A t \in Tabs : busy[t] => Open(t)
Clean == bad = {}
TrippedMeansNone == tripped => live = 0
Settles == proc \in {"leasing", "starting", "ending"} ~> proc \in {"none", "up"}
=============================================================================
