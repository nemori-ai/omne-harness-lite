---------------------------- MODULE FileDraft ----------------------------
(* One file of a workspace open in one window. The person types, saves, looks away, comes back;  *)
(* agents write the same file; an answer may be lost on the way. A content is one value per       *)
(* place. When the file changes under a draft, the window merges place by place: a place only     *)
(* one side changed goes in by itself, a place both changed is marked and left for the person.    *)
(* The server writes a save only on the content the window last read (see ContentSwap).           *)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Merge,        \* "marks": as specified. "mine", "theirs": an overlap is settled without asking.
                \* "follow": what is on disk replaces the draft. "baseOnly": the new version becomes
                \* the base and the draft is left as it was. "askAll": every change is an overlap
  OneSave,      \* TRUE: a second press while a save is under way sends nothing
  AskAfterLoss, \* TRUE: after silence the window asks about that save before it does anything else
  Conditional,  \* TRUE: the server compares the content the save was based on
  KeepOnClose,  \* TRUE: closing the tab keeps an unsaved draft and its base on this device
  KeepShown,    \* TRUE: "keep mine" is based on what the person was shown, not on what is there now
  AgentPlaces, TypePlaces, \* where agents write, where the person types
  MaxAgent, MaxTyped, MaxSend

Places == 1..2
None == 99
VARIABLES
  disk,    \* what the file holds. 0 is the original, 1.. an agent's, 11.. the person's
  read,    \* the version the window last read; a save carries it as its condition
  base,    \* what the draft is measured against; it lags behind read only at a marked place
  draft,   \* what the window shows; no draft means draft = base
  marks,   \* at an overlap the other side's value, None elsewhere
  state,   \* "open" "saving" "unsure" "closed" "closedAsk"
  sent, replies, \* saves and answers on their way
  wait,    \* the save the window waits for
  wrote,   \* the saves the server knows it has written
  agent, typed, sends,
  owed,    \* what the person typed that is not saved, not typed over, not given up
  seen,    \* values the person had before the eyes
  lost     \* values a save took away although the person had not seen them

vars == <<disk, read, base, draft, marks, state, sent, replies, wait, wrote, agent, typed, sends, owed, seen, lost>>
NoMarks == [p \in Places |-> None]
Original == [p \in Places |-> 0]
Values(c) == {c[p] : p \in Places}

Init ==
  /\ disk = Original /\ read = Original /\ base = Original /\ draft = Original /\ marks = NoMarks
  /\ state = "open" /\ sent = {} /\ replies = {} /\ wrote = {}
  /\ wait = [id |-> 0, cond |-> Original, put |-> Original]
  /\ agent = 0 /\ typed = 0 /\ sends = 0 /\ owed = {} /\ seen = {0} /\ lost = {}

(* Someone else writes one place, or puts the original back there. *)
Agent(p) ==
  /\ agent < MaxAgent /\ agent' = agent + 1
  /\ \/ disk' = [disk EXCEPT ![p] = agent + 1]
     \/ disk[p] # 0 /\ disk' = [disk EXCEPT ![p] = 0]
  /\ UNCHANGED <<read, base, draft, marks, state, sent, replies, wait, wrote, typed, sends, owed, seen, lost>>

(* Three-way merge of the draft, from base b, with what is on disk now. *)
TakeIn(b) ==
  LET mine(p) == draft[p] # b[p]
      over(p) == IF Merge = "askAll" THEN disk[p] # b[p] /\ \E q \in Places : mine(q)
                 ELSE mine(p) /\ disk[p] # b[p] /\ disk[p] # draft[p]
      mark(p) == over(p) /\ Merge \in {"marks", "askAll"}
  IN /\ read' = disk
     /\ marks' = [p \in Places |-> IF mark(p) THEN disk[p] ELSE None]
     /\ base' = [p \in Places |-> IF mark(p) THEN b[p] ELSE disk[p]]
     /\ draft' = CASE Merge = "follow" -> disk
                   [] Merge = "baseOnly" /\ (\E p \in Places : mine(p)) -> draft
                   [] OTHER -> [p \in Places |->
                        IF mark(p) THEN draft[p]
                        ELSE IF mine(p) /\ ~(over(p) /\ Merge = "theirs") THEN draft[p] ELSE disk[p]]
     /\ seen' = seen \cup Values(draft')

(* The window hears that the file may have changed and reads it. *)
Refresh ==
  /\ state = "open" /\ read # disk /\ TakeIn(base)
  /\ UNCHANGED <<disk, state, sent, replies, wait, wrote, agent, typed, sends, owed, lost>>

Type(p) ==
  /\ state \in {"open", "saving", "unsure"} /\ typed < MaxTyped /\ typed' = typed + 1
  /\ draft' = [draft EXCEPT ![p] = 11 + typed]
  /\ owed' = (owed \ {draft[p]}) \cup {11 + typed} /\ seen' = seen \cup {11 + typed}
  /\ UNCHANGED <<disk, read, base, marks, state, sent, replies, wait, wrote, agent, sends, lost>>

(* The person presses save, or the window sends the merged draft again after a conflict. *)
Press ==
  /\ draft # base /\ marks = NoMarks /\ sends < MaxSend
  /\ state = "open" \/ (~OneSave /\ state = "saving")
  /\ LET s == [id |-> sends + 1, cond |-> read, put |-> draft] IN sent' = sent \cup {s} /\ wait' = s
  /\ state' = "saving" /\ sends' = sends + 1
  /\ UNCHANGED <<disk, read, base, draft, marks, replies, wrote, agent, typed, owed, seen, lost>>

Serve(s) ==
  /\ s \in sent /\ sent' = sent \ {s}
  /\ \/ replies' = replies \cup {<<s.id, "refused">>} /\ UNCHANGED <<disk, wrote, owed, lost>>
     \/ /\ ~Conditional \/ disk = s.cond
        /\ disk' = s.put /\ replies' = replies \cup {<<s.id, "saved">>} /\ wrote' = wrote \cup {s.id}
        /\ owed' = owed \ Values(s.put)
        /\ lost' = lost \cup {disk[p] : p \in {q \in Places : s.put[q] # disk[q] /\ disk[q] \notin seen}}
     \/ /\ Conditional /\ disk # s.cond
        /\ replies' = replies \cup {<<s.id, "conflict">>} /\ UNCHANGED <<disk, wrote, owed, lost>>
  /\ UNCHANGED <<read, base, draft, marks, state, wait, agent, typed, sends, seen>>

Hear(r) ==
  /\ r \in replies /\ replies' = replies \ {r}
  /\ IF state = "saving" /\ r[1] = wait.id
     THEN /\ state' = "open"
          /\ CASE r[2] = "saved" -> read' = wait.put /\ base' = wait.put /\ UNCHANGED <<draft, marks, seen>>
               [] r[2] = "refused" -> UNCHANGED <<read, base, draft, marks, seen>>
               [] r[2] = "conflict" -> TakeIn(base)
     ELSE UNCHANGED <<read, base, draft, marks, state, seen>>
  /\ UNCHANGED <<disk, sent, wait, wrote, agent, typed, sends, owed, lost>>

(* The window does not hear: the request or the answer is lost, or the request is still on its    *)
(* way and may arrive later.                                                                       *)
Lose ==
  /\ state = "saving"
  /\ \/ sent' = sent \ {wait} /\ UNCHANGED replies
     \/ replies' = {r \in replies : r[1] # wait.id} /\ UNCHANGED sent
  /\ state' = IF AskAfterLoss THEN "unsure" ELSE "open"
  /\ UNCHANGED <<disk, read, base, draft, marks, wait, wrote, agent, typed, sends, owed, seen, lost>>

(* The window asks what became of that save. One that had not arrived is refused from then on.    *)
(* The server knows, or it was restarted and does not: then a place that holds what was to be     *)
(* saved counts as saved.                                                                          *)
Ask ==
  /\ state = "unsure" /\ sent' = sent \ {wait} /\ state' = "open"
  /\ \/ TakeIn(IF wait.id \in wrote THEN wait.put ELSE base)
     \/ TakeIn([p \in Places |-> IF disk[p] = wait.put[p] THEN wait.put[p] ELSE base[p]])
  /\ UNCHANGED <<disk, replies, wait, wrote, agent, typed, sends, owed, lost>>

(* At a marked place both are shown. The person keeps the draft there, or gives it up there. *)
KeepMine(p) ==
  /\ state = "open" /\ marks[p] # None
  /\ base' = [base EXCEPT ![p] = IF KeepShown THEN marks[p] ELSE disk[p]]
  /\ read' = IF KeepShown THEN read ELSE disk
  /\ marks' = [marks EXCEPT ![p] = None] /\ seen' = seen \cup {marks[p]}
  /\ UNCHANGED <<disk, draft, state, sent, replies, wait, wrote, agent, typed, sends, owed, lost>>
TakeTheirs(p) ==
  /\ state = "open" /\ marks[p] # None
  /\ base' = [base EXCEPT ![p] = marks[p]] /\ draft' = [draft EXCEPT ![p] = marks[p]]
  /\ marks' = [marks EXCEPT ![p] = None] /\ seen' = seen \cup {marks[p]}
  /\ owed' = owed \ {draft[p]}
  /\ UNCHANGED <<disk, read, state, sent, replies, wait, wrote, agent, typed, sends, lost>>

(* The draft, its base and the save under way are kept; marks are worked out again on opening. *)
Close ==
  /\ state \in {"open", "saving", "unsure"}
  /\ state' = IF state = "open" THEN "closed" ELSE "closedAsk"
  /\ draft' = IF KeepOnClose THEN draft ELSE base
  /\ marks' = NoMarks
  /\ UNCHANGED <<disk, read, base, sent, replies, wait, wrote, agent, typed, sends, owed, seen, lost>>
Open ==
  /\ \/ /\ state = "closedAsk" /\ AskAfterLoss /\ state' = "unsure"
        /\ UNCHANGED <<read, base, draft, marks, seen>>
     \/ /\ state = "closed" \/ (state = "closedAsk" /\ ~AskAfterLoss)
        /\ state' = "open" /\ TakeIn(base)
  /\ UNCHANGED <<disk, sent, replies, wait, wrote, agent, typed, sends, owed, lost>>

Next == \/ Refresh \/ Press \/ Lose \/ Ask \/ Close \/ Open
        \/ (\E p \in AgentPlaces : Agent(p)) \/ (\E p \in TypePlaces : Type(p))
        \/ (\E p \in Places : KeepMine(p) \/ TakeTheirs(p))
        \/ \E s \in sent : Serve(s) \/ \E r \in replies : Hear(r)
Spec == Init /\ [][Next]_vars

(* What the person typed goes only when it is saved, typed over or given up by the person. *)
DraftStays == owed \subseteq Values(draft)
(* What a save takes away, the person had seen. *)
NothingUnseenVanishes == lost = {}
(* The person is asked only where both sides changed the same place. *)
AskOnlyOnOverlap == \A p \in Places : marks[p] # None =>
                      draft[p] # base[p] /\ marks[p] # base[p] /\ marks[p] # draft[p]
(* Shown as unchanged only when what is shown is the version last read. *)
CleanIsHonest == (state = "open" /\ draft = base) => draft = read
(* A save the window no longer waits for does not land behind its back. *)
NoLateSave == state = "open" => sent = {}

(* With agents and the person in different places it must hold; anywhere else it must not. *)
NeverAsked == marks = NoMarks
(* Must be violated: both sides are in the file. *)
NeverBoth == ~(\E p, q \in Places : disk[p] > 10 /\ disk[q] \in 1..10)
=============================================================================
