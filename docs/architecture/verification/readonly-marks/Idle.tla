--------------------------------- MODULE Idle ---------------------------------
(* 没人用的一份怎样收：一份只为一个会话的 DRB，两个会话，闲置检查。             *)
(* 选着谁、归没归档在会话的日志里；经手与睡醒在 DRB 的存储里，两处各自提交。      *)
EXTENDS Naturals, FiniteSets
CONSTANTS Budget,
  Sleeps,    \* TRUE：没人用就睡下；FALSE：没人用就释放（现在的写法）
  AsksSeq,   \* 睡下的那次提交核经手从读到现在没动过
  Hides      \* 没人用而睡下的，列表里不列
VARIABLES sel, arch, life, hidden, seq, owes, saw, left
vars == <<sel, arch, life, hidden, seq, owes, saw, left>>
Ses == {"p", "c"}
Busy == sel \ arch
NoLook == [on |-> FALSE]
Init == /\ sel = {"p"} /\ arch = {} /\ life = "awake" /\ hidden = FALSE /\ seq = 0
        /\ owes = {} /\ saw = NoLook /\ left = Budget
Spend == left > 0 /\ left' = left - 1
\* 会话自己提交；提交之后欠 DRB 一次告诉
Select(s) == /\ Spend /\ s \notin sel \cup arch /\ life # "gone" /\ sel' = sel \cup {s}
             /\ owes' = owes \cup {s} /\ UNCHANGED <<arch, life, hidden, seq, saw>>
Leave(s) == /\ Spend /\ s \in Busy /\ sel' = sel \ {s}
            /\ owes' = owes \cup {s} /\ UNCHANGED <<arch, life, hidden, seq, saw>>
Archive(s) == /\ Spend /\ arch' = (arch \ {s}) \cup ({s} \ arch)
              /\ owes' = owes \cup {s} /\ UNCHANGED <<sel, life, hidden, seq, saw>>
\* 告诉：记一条经手；有没归档的会话在用就醒，并且列得出来；只要还有人选着就不藏
Tell(s) == /\ s \in owes /\ owes' = owes \ {s} /\ seq' = seq + 1
           /\ life' = IF life = "asleep" /\ s \in Busy THEN "awake" ELSE life
           /\ hidden' = (hidden /\ s \notin sel)
           /\ UNCHANGED <<sel, arch, saw, left>>
\* 闲置检查：先读，再提交，中间别的都能插进来
Look == /\ ~saw.on /\ life # "gone" /\ Busy = {} /\ ~(life = "asleep" /\ (hidden \/ sel # {} \/ ~Hides))
        /\ saw' = [on |-> TRUE, seq |-> seq, none |-> sel = {}]
        /\ UNCHANGED <<sel, arch, life, hidden, seq, owes, left>>
Close == /\ saw.on /\ saw' = NoLook
         /\ LET go == ~AsksSeq \/ saw.seq = seq IN
            /\ life' = IF ~go \/ life = "gone" THEN life ELSE IF Sleeps \/ ~saw.none THEN "asleep" ELSE "gone"
            /\ hidden' = (hidden \/ (go /\ Hides /\ saw.none))
         /\ UNCHANGED <<sel, arch, seq, owes, left>>
Next == Look \/ Close \/ \E s \in Ses : Select(s) \/ Leave(s) \/ Tell(s) \/ Archive(s)
Spec == Init /\ [][Next]_vars
\* 会话选着的那一份一定还在
NothingDangles == sel # {} => life # "gone"
Settled == owes = {} /\ ~saw.on
\* 告诉都送到了、没有查到一半的：有人用就醒着
AwakeWhenUsed == (Settled /\ Busy # {}) => life = "awake"
\* 有人选着的（归档的也算）列得出来
ListedWhenUsed == (Settled /\ sel # {}) => ~hidden
\* 闲置检查没有事可做了的时候：没人用的不在列表里
HiddenWhenUnused == (Settled /\ ~ENABLED Look /\ sel = {}) => hidden \/ life = "gone"
NeverHidden == ~hidden
===============================================================================
