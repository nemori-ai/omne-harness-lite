---------------------------- MODULE FileDraft ----------------------------
(* One file of a workspace open in one window. The person types, saves, looks away, comes back;  *)
(* agents write the same file; an answer may be lost on the way. The window holds what it read,  *)
(* the draft, and at most one save under way. The server writes a save only on the content it    *)
(* was based on (see ContentSwap).                                                                *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  OneSave,      \* TRUE: a second press while a save is under way sends nothing
  AskAfterLoss, \* TRUE: after a lost answer the window reads the file before it does anything else
  Conditional,  \* TRUE: the server compares the content the save was based on
  KeepOnClose,  \* TRUE: closing the tab keeps an unsaved draft on this device
  Follow,       \* TRUE: a change on disk replaces what is shown only while there is no draft
  MaxAgent, MaxTyped, MaxSend

None == 99
VARIABLES
  disk,         \* what the file holds: a content name
  shown,        \* what the window read last
  draft,        \* None, or the content typed
  state,        \* "clean" "dirty" "saving" "unsure" "conflict" "closed"
  sent,         \* saves on their way: records [base, put]
  replies,      \* answers on their way
  wait,         \* the save the window waits for
  stored,       \* the draft kept on this device
  next, agent, typed, sends,
  gone,         \* drafts that are nowhere any more without the person having said so
  blind         \* contents written over although the writer had not seen them

vars == <<disk, shown, draft, state, sent, replies, wait, stored, next, agent, typed, sends, gone, blind>>
NoSave == [base |-> None, put |-> None]

Init ==
  /\ disk = 0 /\ shown = 0 /\ draft = None /\ state = "clean" /\ sent = {} /\ replies = {}
  /\ wait = NoSave /\ stored = None /\ next = 1 /\ agent = 0 /\ typed = 0 /\ sends = 0
  /\ gone = {} /\ blind = {}

Agent ==
  /\ agent < MaxAgent /\ agent' = agent + 1 /\ disk' = next /\ next' = next + 1
  /\ UNCHANGED <<shown, draft, state, sent, replies, wait, stored, typed, sends, gone, blind>>

(* The window hears that the file may have changed and reads it. *)
Refresh ==
  /\ state \in {"clean", "dirty"} /\ shown # disk
  /\ IF state = "clean" THEN shown' = disk /\ UNCHANGED <<draft, state, gone>>
     ELSE IF Follow THEN state' = "conflict" /\ UNCHANGED <<shown, draft, gone>>
     ELSE shown' = disk /\ draft' = None /\ state' = "clean" /\ gone' = gone \cup {draft}
  /\ UNCHANGED <<disk, sent, replies, wait, stored, next, agent, typed, sends, blind>>

Type ==
  /\ state # "closed" /\ typed < MaxTyped /\ typed' = typed + 1
  /\ draft' = next /\ next' = next + 1
  /\ state' = IF state = "clean" THEN "dirty" ELSE state
  /\ UNCHANGED <<disk, shown, sent, replies, wait, stored, agent, sends, gone, blind>>

Press ==
  /\ draft # None /\ sends < MaxSend
  /\ state = "dirty" \/ (~OneSave /\ state = "saving")
  /\ LET s == [base |-> shown, put |-> draft] IN sent' = sent \cup {s} /\ wait' = s
  /\ state' = "saving" /\ sends' = sends + 1
  /\ UNCHANGED <<disk, shown, draft, replies, stored, next, agent, typed, gone, blind>>

Serve(s) ==
  /\ s \in sent /\ sent' = sent \ {s}
  /\ IF ~Conditional \/ disk = s.base
     THEN /\ disk' = s.put /\ replies' = replies \cup {<<s, "saved">>}
          /\ blind' = IF disk = s.base THEN blind ELSE blind \cup {disk}
     ELSE /\ replies' = replies \cup {<<s, "conflict">>} /\ UNCHANGED <<disk, blind>>
  /\ UNCHANGED <<shown, draft, state, wait, stored, next, agent, typed, sends, gone>>

Hear(r) ==
  /\ r \in replies /\ replies' = replies \ {r}
  /\ IF state = "saving" /\ r[1] = wait
     THEN IF r[2] = "saved"
          THEN /\ shown' = r[1].put
               /\ draft' = (IF draft = r[1].put THEN None ELSE draft)
               /\ state' = IF draft = r[1].put THEN "clean" ELSE "dirty"
          ELSE state' = "conflict" /\ UNCHANGED <<shown, draft>>
     ELSE UNCHANGED <<shown, draft, state>>
  /\ UNCHANGED <<disk, sent, wait, stored, next, agent, typed, sends, gone, blind>>

(* The answer, or the request itself, is lost; the window only knows that it did not hear. *)
Lose ==
  /\ state = "saving"
  /\ \/ sent' = sent \ {wait} /\ UNCHANGED replies
     \/ replies' = {r \in replies : r[1] # wait} /\ wait \notin sent /\ UNCHANGED sent
  /\ IF AskAfterLoss THEN state' = "unsure" ELSE state' = "dirty"
  /\ UNCHANGED <<disk, shown, draft, wait, stored, next, agent, typed, sends, gone, blind>>

Ask ==
  /\ state = "unsure" /\ wait \notin sent
  /\ IF disk = wait.put
     THEN /\ shown' = disk /\ draft' = (IF draft = wait.put THEN None ELSE draft)
          /\ state' = IF draft = wait.put THEN "clean" ELSE "dirty"
     ELSE IF disk = wait.base THEN state' = "dirty" /\ UNCHANGED <<shown, draft>>
     ELSE state' = "conflict" /\ UNCHANGED <<shown, draft>>
  /\ UNCHANGED <<disk, sent, replies, wait, stored, next, agent, typed, sends, gone, blind>>

(* In a conflict both are shown. The person keeps the draft, now based on what is there, or      *)
(* gives it up. *)
KeepMine ==
  /\ state = "conflict" /\ shown' = disk /\ state' = "dirty"
  /\ UNCHANGED <<disk, draft, sent, replies, wait, stored, next, agent, typed, sends, gone, blind>>
TakeTheirs ==
  /\ state = "conflict" /\ shown' = disk /\ draft' = None /\ state' = "clean"
  /\ UNCHANGED <<disk, sent, replies, wait, stored, next, agent, typed, sends, gone, blind>>

Close ==
  /\ state # "closed" /\ state' = "closed"
  /\ stored' = IF KeepOnClose THEN draft ELSE None
  /\ gone' = IF ~KeepOnClose /\ draft # None /\ draft # disk THEN gone \cup {draft} ELSE gone
  /\ draft' = None
  /\ UNCHANGED <<disk, shown, sent, replies, wait, next, agent, typed, sends, blind>>
Open ==
  /\ state = "closed" /\ sent = {} /\ stored' = None
  /\ draft' = (IF stored = disk THEN None ELSE stored)
  /\ IF stored = None \/ stored = disk THEN state' = "clean" /\ shown' = disk
     ELSE IF shown = disk THEN state' = "dirty" /\ UNCHANGED shown
     ELSE state' = "conflict" /\ UNCHANGED shown
  /\ UNCHANGED <<disk, sent, replies, wait, next, agent, typed, sends, gone, blind>>

Next == \/ Agent \/ Refresh \/ Type \/ Press \/ Lose \/ Ask \/ KeepMine \/ TakeTheirs \/ Close \/ Open
        \/ \E s \in sent : Serve(s) \/ \E r \in replies : Hear(r)
Spec == Init /\ [][Next]_vars

(* A draft goes only when it is saved or the person gives it up. *)
DraftStays == gone = {}
(* Nothing is written over that the window had not shown. *)
NoBlindWrite == blind = {}
(* "clean" is said only of what the file held when it was read or saved. *)
CleanIsHonest == state = "clean" => draft = None
(* A save the window no longer waits for does not land behind its back. *)
NoLateSave == (state \in {"clean", "dirty"}) => sent = {}
=============================================================================
