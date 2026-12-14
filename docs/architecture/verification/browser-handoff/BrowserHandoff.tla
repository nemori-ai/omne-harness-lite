---------------------------- MODULE BrowserHandoff ----------------------------
(* One tab of an agent's browser, the hand-off card for it, and the tool call that waits on the card.

   The tab is held by the agent or by the person, never by both. The person holds it for one of two reasons: a
   hand-off card of the agent ("card"), or the person took it over ("person"). The window of the tab is hidden or
   shown. The card and the waiting call are durable; the tab and its window are live and are lost when the process
   that holds the browser falls.

   The rules under test:
     - GuardHeld: the facility refuses every action of the agent on a tab the person holds;
     - ShowOnlyHeld: showing the window gives the tab to the person first;
     - ReturnOnAnswer: consuming the person's answer gives the tab back and hides the window before the call
       continues;
     - ReclaimOnEnd: when the work a card belongs to ends, a tab held for that card goes back and its window hides.

   Properties: the agent never acts on a tab the person holds (NoActWhileHeld); a shown window belongs to an open
   tab the person holds (WindowOnlyForPerson); a tab is held for a card only while the work runs and the card is
   pending or decided (CardHoldEnds); the call never continues with the tab still held for its card
   (ReturnedBeforeResume); an answered card is consumed or its call ends (Answered). Every bad-*.cfg drops one rule
   and must end in a violation. *)
EXTENDS Naturals

CONSTANTS GuardHeld, ShowOnlyHeld, ReturnOnAnswer, ReclaimOnEnd, MaxWorks, MaxCrashes

ASSUME /\ GuardHeld \in BOOLEAN /\ ShowOnlyHeld \in BOOLEAN
       /\ ReturnOnAnswer \in BOOLEAN /\ ReclaimOnEnd \in BOOLEAN

VARIABLES tab,      \* open or gone
          holder,   \* agent or person
          reason,   \* why the person holds it: none, card or person
          window,   \* hidden or shown
          card,     \* none, pending, decided or void
          call,     \* idle, waiting, resumed or ended
          work,     \* running or ended
          works, crashes,
          actedWhileHeld, resumedHeld  \* what must never have happened

vars == <<tab, holder, reason, window, card, call, work, works, crashes, actedWhileHeld, resumedHeld>>

Init == /\ tab = "open" /\ holder = "agent" /\ reason = "none" /\ window = "hidden"
        /\ card = "none" /\ call = "idle" /\ work = "running"
        /\ works = 0 /\ crashes = 0
        /\ actedWhileHeld = FALSE /\ resumedHeld = FALSE

(* The agent acts on the tab: open, find, read, act, shot, sign in. A refused action changes nothing. *)
AgentAct == /\ work = "running" /\ tab = "open"
            /\ (holder = "agent" \/ ~GuardHeld)
            /\ actedWhileHeld' = (actedWhileHeld \/ holder = "person")
            /\ UNCHANGED <<tab, holder, reason, window, card, call, work, works, crashes, resumedHeld>>

(* The agent hands the tab off: the card is registered and the tab is the person's from that moment. *)
AgentHandoff == /\ work = "running" /\ tab = "open" /\ card = "none" /\ call = "idle"
                /\ card' = "pending" /\ call' = "waiting"
                /\ holder' = "person"
                /\ reason' = IF holder = "person" THEN reason ELSE "card"
                /\ UNCHANGED <<tab, window, work, works, crashes, actedWhileHeld, resumedHeld>>

(* The person asks to see the tab's window: from a card, or on their own. *)
PersonShow == /\ tab = "open"
              /\ window' = "shown"
              /\ IF ShowOnlyHeld
                   THEN /\ holder' = "person"
                        /\ reason' = IF holder = "person" THEN reason ELSE "person"
                   ELSE UNCHANGED <<holder, reason>>
              /\ UNCHANGED <<tab, card, call, work, works, crashes, actedWhileHeld, resumedHeld>>

PersonHide == /\ window = "shown"
              /\ window' = "hidden"
              /\ UNCHANGED <<tab, holder, reason, card, call, work, works, crashes, actedWhileHeld, resumedHeld>>

(* The person gives back a tab they took over. While a card is pending, giving back is answering the card. *)
PersonRelease == /\ tab = "open" /\ holder = "person" /\ card # "pending"
                 /\ holder' = "agent" /\ reason' = "none" /\ window' = "hidden"
                 /\ UNCHANGED <<tab, card, call, work, works, crashes, actedWhileHeld, resumedHeld>>

(* The person answers the card. Human intervention refuses an answer once the work has ended. *)
PersonAnswer == /\ card = "pending" /\ work = "running"
                /\ card' = "decided"
                /\ UNCHANGED <<tab, holder, reason, window, call, work, works, crashes, actedWhileHeld, resumedHeld>>

(* The waiting call takes the decision, the facility reads the page again, and the call continues. *)
Consume == /\ card = "decided" /\ call = "waiting" /\ tab = "open"
           /\ call' = "resumed"
           /\ IF ReturnOnAnswer
                THEN /\ holder' = "agent" /\ reason' = "none" /\ window' = "hidden"
                ELSE UNCHANGED <<holder, reason, window>>
           /\ resumedHeld' = (resumedHeld \/ (~ReturnOnAnswer /\ reason = "card"))
           /\ UNCHANGED <<tab, card, work, works, crashes, actedWhileHeld>>

Rearm == /\ work = "running" /\ call = "resumed"
         /\ card' = "none" /\ call' = "idle"
         /\ UNCHANGED <<tab, holder, reason, window, work, works, crashes, actedWhileHeld, resumedHeld>>

(* The work the card belongs to ends: cancelled, finished or archived. A pending card is void. *)
WorkEnds == /\ work = "running"
            /\ work' = "ended"
            /\ card' = IF card = "pending" THEN "void" ELSE card
            /\ call' = IF call = "waiting" THEN "ended" ELSE call
            /\ IF ReclaimOnEnd /\ reason = "card"
                 THEN /\ holder' = "agent" /\ reason' = "none" /\ window' = "hidden"
                 ELSE UNCHANGED <<holder, reason, window>>
            /\ UNCHANGED <<tab, works, crashes, actedWhileHeld, resumedHeld>>

NextWork == /\ work = "ended" /\ works < MaxWorks
            /\ works' = works + 1 /\ work' = "running" /\ card' = "none" /\ call' = "idle"
            /\ UNCHANGED <<tab, holder, reason, window, crashes, actedWhileHeld, resumedHeld>>

(* The process that holds the browser falls: the tab and its window are gone; the card and the call remain. *)
Crash == /\ crashes < MaxCrashes
         /\ crashes' = crashes + 1
         /\ tab' = "gone" /\ window' = "hidden" /\ holder' = "agent" /\ reason' = "none"
         /\ UNCHANGED <<card, call, work, works, actedWhileHeld, resumedHeld>>

(* The waiting call is recognised after the fall: its tab is gone, so the call ends and a pending card is void. *)
Reconcile == /\ tab = "gone" /\ call = "waiting"
             /\ call' = "ended"
             /\ card' = IF card = "pending" THEN "void" ELSE card
             /\ UNCHANGED <<tab, holder, reason, window, work, works, crashes, actedWhileHeld, resumedHeld>>

Reopen == /\ tab = "gone" /\ work = "running" /\ call # "waiting"
          /\ tab' = "open"
          /\ UNCHANGED <<holder, reason, window, card, call, work, works, crashes, actedWhileHeld, resumedHeld>>

Next == \/ AgentAct \/ AgentHandoff \/ PersonShow \/ PersonHide \/ PersonRelease \/ PersonAnswer
        \/ Consume \/ Rearm \/ WorkEnds \/ NextWork \/ Crash \/ Reconcile \/ Reopen

Spec == Init /\ [][Next]_vars /\ WF_vars(Consume) /\ WF_vars(Reconcile)

NoActWhileHeld == ~actedWhileHeld
WindowOnlyForPerson == window = "shown" => (tab = "open" /\ holder = "person")
CardHoldEnds == reason = "card" => (work = "running" /\ card \in {"pending", "decided"})
ReturnedBeforeResume == ~resumedHeld
Answered == (card = "decided" /\ call = "waiting") ~> (call # "waiting")
=============================================================================
