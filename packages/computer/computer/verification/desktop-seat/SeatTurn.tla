---------------------------- MODULE SeatTurn ----------------------------
(* The one seat of a login session: front application, real pointer and real keys, general pasteboard.
   The person lends it, agents take turns in it, the person takes it back at any moment. The process that
   holds the turns can fall; the native helper that posts the events can fall. *)
EXTENDS Naturals
CONSTANTS AskFirst,    (* a turn needs a loan still in force, re-read at the moment of the turn *)
          SettleFirst, (* "it is yours again" is said only after the turn has ended and everything is put back *)
          OwnedOnly,   (* put the old clipboard back only while ours is still the last write *)
          Note,        (* what is about to be pressed or borrowed is noted where a successor can read it *)
          OneLock,     (* the right to post is an operating-system lock of the login session *)
          MaxCopies, MaxFalls, MaxTurns
Agents == {"a","b"}
Servers == {"s1","s2"}      (* two service instances on the same machine; a runs under s1, b under s2 *)
Of(g) == IF g = "a" THEN "s1" ELSE "s2"
VARIABLES loan, said, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two
vars == <<loan, said, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
(* clip: 0.. = the person's n-th copy, 99 = an agent's borrowed content *)
Init == /\ loan = FALSE /\ said = TRUE /\ turn = {} /\ pressed = FALSE /\ clip = 0 /\ saved = 0
        /\ copies = 0 /\ noted = FALSE /\ falls = 0 /\ turns = 0 /\ posted = FALSE /\ two = FALSE
Lend == /\ ~loan /\ said /\ loan' = TRUE /\ said' = FALSE
        /\ UNCHANGED <<turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
Take(g) == /\ turns < MaxTurns /\ turns' = turns + 1 /\ g \notin turn
           /\ AskFirst => loan
           /\ IF OneLock THEN turn = {} ELSE \A h \in turn : Of(h) # Of(g)
           /\ ~pressed /\ clip # 99 /\ ~noted
           /\ turn' = turn \cup {g} /\ two' = (two \/ turn # {})
           /\ UNCHANGED <<loan, said, pressed, clip, saved, copies, noted, falls, posted>>
Press(g) == /\ g \in turn /\ ~pressed /\ (AskFirst => loan)
            /\ pressed' = TRUE /\ noted' = Note
            /\ posted' = (posted \/ said)
            /\ UNCHANGED <<loan, said, turn, clip, saved, copies, falls, turns, two>>
Lift(g) == /\ g \in turn /\ pressed /\ pressed' = FALSE /\ noted' = (clip = 99 /\ Note)
           /\ UNCHANGED <<loan, said, turn, clip, saved, copies, falls, turns, posted, two>>
Borrow(g) == /\ g \in turn /\ clip # 99 /\ (AskFirst => loan)
             /\ saved' = clip /\ clip' = 99 /\ noted' = Note
             /\ UNCHANGED <<loan, said, turn, pressed, copies, falls, turns, posted, two>>
Return(g) == /\ g \in turn /\ saved # clip /\ (OwnedOnly => clip = 99)
             /\ clip' = saved /\ noted' = (pressed /\ Note)
             /\ UNCHANGED <<loan, said, turn, pressed, saved, copies, falls, turns, posted, two>>
Leave(g) == /\ g \in turn /\ ~pressed /\ clip # 99 /\ turn' = turn \ {g} /\ noted' = FALSE
            /\ UNCHANGED <<loan, said, pressed, clip, saved, copies, falls, turns, posted, two>>
PersonCopies == /\ copies < MaxCopies /\ copies' = copies + 1 /\ clip' = copies + 1
                /\ UNCHANGED <<loan, said, turn, pressed, saved, noted, falls, turns, posted, two>>
TakeBack == /\ loan /\ loan' = FALSE
            /\ UNCHANGED <<said, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
Say == /\ ~loan /\ ~said
       /\ SettleFirst => (turn = {} /\ ~pressed /\ clip # 99 /\ ~noted)
       /\ said' = TRUE
       /\ UNCHANGED <<loan, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
Fall == /\ falls < MaxFalls /\ turn # {} /\ falls' = falls + 1 /\ turn' = {}
        /\ UNCHANGED <<loan, said, pressed, clip, saved, copies, noted, turns, posted, two>>
(* the successor reads the note, lifts, and puts the clipboard back if it is still ours *)
Heal == /\ turn = {} /\ noted
        /\ pressed' = FALSE /\ clip' = (IF clip = 99 THEN saved ELSE clip) /\ noted' = FALSE
        /\ UNCHANGED <<loan, said, turn, saved, copies, falls, turns, posted, two>>
Next == \/ Lend \/ TakeBack \/ Say \/ PersonCopies \/ Fall \/ Heal
        \/ \E g \in Agents : Take(g) \/ Press(g) \/ Lift(g) \/ Borrow(g) \/ Return(g) \/ Leave(g)
Spec == Init /\ [][Next]_vars /\ WF_vars(Say) /\ WF_vars(Heal)
        /\ \A g \in Agents : SF_vars(Lift(g)) /\ SF_vars(Return(g)) /\ SF_vars(Leave(g))
OneTurn == ~two
YoursMeansYours == said => (~pressed /\ clip # 99 /\ turn = {})
NothingAfter == ~posted
CopyKept == (turn = {} /\ clip # 99) => clip = copies
GivenBack == (~loan /\ ~said) ~> (said \/ loan)
=============================================================================
