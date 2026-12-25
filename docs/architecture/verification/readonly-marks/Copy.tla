--------------------------------- MODULE Copy ---------------------------------
(* 隔离副本点名不许写它的源。D 里一直挂着能写的大目录 W，源 Q 在 W 里。          *)
(* 副本拿掉之后，源仍写不了，直到有人把源自己点名挂上，或人把副本拿掉。           *)
EXTENDS Naturals
CONSTANTS Budget,
  Stays,        \* agent 拿掉副本，它那一条留着
  AnyoneNames,  \* 点名挂上源的可以是 agent；FALSE：只有人放开才算
  OnlyNamed     \* 盖住源的大目录不算点名挂上了源
VARIABLES copy, src, sel, carries, barred, left
vars == <<copy, src, sel, carries, barred, left>>
\* copy：D 里的副本，in、out（拿掉了、那一条还在）、no；src：D 里源自己那一样；sel：会话选着 D、大目录或源自己
Init == copy = "no" /\ src = FALSE /\ sel = "D" /\ carries = FALSE /\ barred = FALSE /\ left = Budget
Named == sel = "Q" \/ (sel = "D" /\ src) \/ (~OnlyNamed /\ sel \in {"D", "W"})
SrcNamed == sel = "Q" \/ (sel = "D" /\ src)
Present == sel = "D" /\ copy = "in"
Known == (carries \/ (sel = "D" /\ copy # "no")) /\ copy # "no"
Cut == Known /\ (Present \/ ~Named \/ ~AnyoneNames)
\* W 与源自己都给出 Q，所以没有这一条时总是写得到
Writes == ~Cut
Spend == left > 0 /\ left' = left - 1
\* 对照物：用着副本以后，Q 一直不许写，直到有人点名挂上源，或人拿掉副本
Track(freed) == barred' = ((barred /\ ~freed /\ ~(sel' = "Q" \/ (sel' = "D" /\ src'))) \/ (sel' = "D" /\ copy' = "in"))
AttachCopy == Spend /\ copy # "in" /\ copy' = "in" /\ UNCHANGED <<src, sel, carries>> /\ Track(FALSE)
AgentDrops == Spend /\ copy = "in" /\ copy' = (IF Stays THEN "out" ELSE "no") /\ UNCHANGED <<src, sel, carries>> /\ Track(FALSE)
PersonDrops == Spend /\ copy # "no" /\ copy' = "no" /\ UNCHANGED <<src, sel, carries>> /\ Track(TRUE)
Source == Spend /\ src' = ~src /\ UNCHANGED <<copy, sel, carries>> /\ Track(FALSE)
Select(t) == Spend /\ t # sel /\ sel' = t /\ carries' = (carries \/ (sel = "D" /\ copy # "no")) /\ UNCHANGED <<copy, src>> /\ Track(FALSE)
Step == carries' = Known /\ UNCHANGED <<copy, src, sel, barred, left>>
Next == AttachCopy \/ AgentDrops \/ PersonDrops \/ Source \/ Step \/ \E t \in {"D", "W", "Q"} : Select(t)
Spec == Init /\ [][Next]_vars
\* 挂着副本，或拿掉之后还没人点名过源：写不进
NeverPastTheCopy == (Present \/ (barred /\ ~SrcNamed)) => ~Writes
\* 副本不在了，源自己被点名挂着：写得了，不等人
NamingIsEnough == (~Present /\ SrcNamed) => Writes
NeverBarredAfter == ~(sel = "W" /\ ~Writes)
===============================================================================
