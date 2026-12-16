---------------------------- MODULE BrowserHandoff ----------------------------
(* One tab of an agent's browser, the hand-off card for it, and the tool call that waits on the card.

   The tab is held by the agent or by the person, never by both. The person holds it for one of two reasons: a
   hand-off card of the agent ("card"), or the person took it over ("person"). The window of the tab is hidden or
   shown. The card and the waiting call are durable; the tab and its window are live and are lost when the process
   that holds the browser falls.

   The holder of the browser does not know whether a card still waits for a person: that fact belongs to human
   intervention. Nothing calls the holder when the work a card belongs to ends. So a tab held for a card that no
   longer waits stays with the person until somebody uses the tab again; the one who uses it asks human
   intervention first and takes the tab back when the card is dead.

   The rules under test:
     - GuardHeld: the facility refuses every action of the agent on a tab the person holds;
     - ShowOnlyHeld: showing the window gives the tab to the person first;
     - ReturnOnAnswer: consuming the person's answer gives the tab back and hides the window before the call
       continues;
     - ReclaimOnUse: an action of the agent on a tab held for a dead card takes the tab back first.

   Properties: the agent never acts on a tab the person holds (NoActWhileHeld); a shown window belongs to an open
   tab the person holds (WindowOnlyForPerson); the agent is never refused because of a card that no longer waits
   (NotBlockedByDeadCard); the call never continues with the tab still held for its card (ReturnedBeforeResume);
   an answered card is consumed or its call ends (Answered). Every bad-*.cfg drops one rule and must end in a
   violation. *)
EXTENDS Naturals

CONSTANTS GuardHeld, ShowOnlyHeld, ReturnOnAnswer, ReclaimOnUse, MaxWorks, MaxCrashes

ASSUME /\ GuardHeld \in BOOLEAN /\ ShowOnlyHeld \in BOOLEAN
       /\ ReturnOnAnswer \in BOOLEAN /\ ReclaimOnUse \in BOOLEAN

VARIABLES tab,      \* open or gone
          holder,   \* agent or person
          reason,   \* why the person holds it: none, card or person
          window,   \* hidden or shown
          card,     \* none, pending, decided or void
          call,     \* idle, waiting, resumed or ended
          work,     \* running or ended
          works, crashes,
          actedWhileHeld, resumedHeld, blockedByDeadCard  \* what must never have happened

vars == <<tab, holder, reason, window, card, call, work, works, crashes,
          actedWhileHeld, resumedHeld, blockedByDeadCard>>

Init == /\ tab = "open" /\ holder = "agent" /\ reason = "none" /\ window = "hidden"
        /\ card = "none" /\ call = "idle" /\ work = "running"
        /\ works = 0 /\ crashes = 0
        /\ actedWhileHeld = FALSE /\ resumedHeld = FALSE /\ blockedByDeadCard = FALSE

(* Human intervention's answer to "does this card still wait for a person, or for its call to take the answer". *)
CardLive == work = "running" /\ call = "waiting" /\ card \in {"pending", "decided"}

HeldForDeadCard == holder = "person" /\ reason = "card" /\ ~CardLive

(* The agent acts on the tab: open, find, read, act, shot, sign in. The one who acts for the agent sees "held for
   a card", asks whether the card still waits, and takes the tab back when it does not. A refused action changes
   nothing but the record of why it was refused. *)
AgentAct ==
  /\ work = "running" /\ tab = "open"
  /\ IF HeldForDeadCard /\ ReclaimOnUse
       THEN /\ holder' = "agent" /\ reason' = "none" /\ window' = "hidden"
            /\ UNCHANGED <<actedWhileHeld, blockedByDeadCard>>
       ELSE IF holder = "person" /\ GuardHeld
              THEN /\ blockedByDeadCard' = (blockedByDeadCard \/ HeldForDeadCard)
                   /\ UNCHANGED <<holder, reason, window, actedWhileHeld>>
              ELSE /\ actedWhileHeld' = (actedWhileHeld \/ holder = "person")
                   /\ UNCHANGED <<holder, reason, window, blockedByDeadCard>>
  /\ UNCHANGED <<tab, card, call, work, works, crashes, resumedHeld>>

(* The agent hands the tab off: the card is registered and the tab is the person's from that moment. A tab still
   held for a dead card is the agent's again first; a tab the person took on their own keeps that reason. *)
AgentHandoff ==
  /\ work = "running" /\ tab = "open" /\ card = "none" /\ call = "idle"
  /\ card' = "pending" /\ call' = "waiting"
  /\ holder' = "person"
  /\ reason' = IF holder = "person" /\ reason = "person" THEN "person" ELSE "card"
  /\ window' = IF HeldForDeadCard THEN "hidden" ELSE window
  /\ UNCHANGED <<tab, work, works, crashes, actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The person asks to see the tab's window: from a card, or on their own. *)
PersonShow == /\ tab = "open"
              /\ window' = "shown"
              /\ IF ShowOnlyHeld
                   THEN /\ holder' = "person"
                        /\ reason' = IF holder = "person" THEN reason ELSE "person"
                   ELSE UNCHANGED <<holder, reason>>
              /\ UNCHANGED <<tab, card, call, work, works, crashes,
                             actedWhileHeld, resumedHeld, blockedByDeadCard>>

PersonHide == /\ window = "shown"
              /\ window' = "hidden"
              /\ UNCHANGED <<tab, holder, reason, card, call, work, works, crashes,
                             actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The person gives back a tab. While its card waits, giving back is answering the card. *)
PersonRelease == /\ tab = "open" /\ holder = "person"
                 /\ ~(reason = "card" /\ CardLive)
                 /\ holder' = "agent" /\ reason' = "none" /\ window' = "hidden"
                 /\ UNCHANGED <<tab, card, call, work, works, crashes,
                                actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The person answers the card. Human intervention refuses an answer once the work has ended. *)
PersonAnswer == /\ card = "pending" /\ work = "running"
                /\ card' = "decided"
                /\ UNCHANGED <<tab, holder, reason, window, call, work, works, crashes,
                               actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The waiting call takes the decision, the facility reads the page again, and the call continues. *)
Consume == /\ card = "decided" /\ call = "waiting" /\ tab = "open"
           /\ call' = "resumed"
           /\ IF ReturnOnAnswer
                THEN /\ holder' = "agent" /\ reason' = "none" /\ window' = "hidden"
                ELSE UNCHANGED <<holder, reason, window>>
           /\ resumedHeld' = (resumedHeld \/ (~ReturnOnAnswer /\ reason = "card"))
           /\ UNCHANGED <<tab, card, work, works, crashes, actedWhileHeld, blockedByDeadCard>>

Rearm == /\ work = "running" /\ call = "resumed"
         /\ card' = "none" /\ call' = "idle"
         /\ UNCHANGED <<tab, holder, reason, window, work, works, crashes,
                        actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The work the card belongs to ends: cancelled, finished or archived. A pending card is void and the call ends.
   Nothing tells the holder of the browser: the tab and its window stay as they are. *)
WorkEnds == /\ work = "running"
            /\ work' = "ended"
            /\ card' = IF card = "pending" THEN "void" ELSE card
            /\ call' = IF call = "waiting" THEN "ended" ELSE call
            /\ UNCHANGED <<tab, holder, reason, window, works, crashes,
                           actedWhileHeld, resumedHeld, blockedByDeadCard>>

NextWork == /\ work = "ended" /\ works < MaxWorks
            /\ works' = works + 1 /\ work' = "running" /\ card' = "none" /\ call' = "idle"
            /\ UNCHANGED <<tab, holder, reason, window, crashes,
                           actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The process that holds the browser falls: the tab and its window are gone; the card and the call remain. *)
Crash == /\ crashes < MaxCrashes
         /\ crashes' = crashes + 1
         /\ tab' = "gone" /\ window' = "hidden" /\ holder' = "agent" /\ reason' = "none"
         /\ UNCHANGED <<card, call, work, works, actedWhileHeld, resumedHeld, blockedByDeadCard>>

(* The person answered and the tab is gone: the call takes the decision and ends with "the environment is gone". *)
Reconcile == /\ tab = "gone" /\ call = "waiting" /\ card = "decided"
             /\ call' = "ended"
             /\ UNCHANGED <<tab, holder, reason, window, card, work, works, crashes,
                            actedWhileHeld, resumedHeld, blockedByDeadCard>>

Reopen == /\ tab = "gone" /\ work = "running" /\ call # "waiting"
          /\ tab' = "open"
          /\ UNCHANGED <<holder, reason, window, card, call, work, works, crashes,
                         actedWhileHeld, resumedHeld, blockedByDeadCard>>

Next == \/ AgentAct \/ AgentHandoff \/ PersonShow \/ PersonHide \/ PersonRelease \/ PersonAnswer
        \/ Consume \/ Rearm \/ WorkEnds \/ NextWork \/ Crash \/ Reconcile \/ Reopen

Spec == Init /\ [][Next]_vars /\ WF_vars(Consume) /\ WF_vars(Reconcile)

NoActWhileHeld == ~actedWhileHeld
WindowOnlyForPerson == window = "shown" => (tab = "open" /\ holder = "person")
NotBlockedByDeadCard == ~blockedByDeadCard
ReturnedBeforeResume == ~resumedHeld
Answered == (card = "decided" /\ call = "waiting") ~> (call # "waiting")
=============================================================================
