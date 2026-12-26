--------------------------------- MODULE Hand ---------------------------------
(* 接续交接建后继：建过之后断电或还在等，下一轮用同一个操作标识再建。            *)
(* 创建的内容每次现算，中间标记（还有模式与型号）可能变了，会话答冲突。           *)
EXTENDS Naturals
CONSTANTS Changes, Crashes, Recognizes
VARIABLES marks, made, done, changes, crashes
vars == <<marks, made, done, changes, crashes>>
Init == marks = 0 /\ made = <<>> /\ done = FALSE /\ changes = 0 /\ crashes = 0
Change == ~done /\ changes < Changes /\ marks' = marks + 1 /\ changes' = changes + 1 /\ UNCHANGED <<made, done, crashes>>
\* 建成了，答复丢了
Lost == ~done /\ crashes < Crashes /\ crashes' = crashes + 1
        /\ made' = (IF made = <<>> THEN <<marks>> ELSE made) /\ UNCHANGED <<marks, done, changes>>
Drive == /\ ~done /\ made' = (IF made = <<>> THEN <<marks>> ELSE made)
         /\ done' = (made \in {<<>>, <<marks>>} \/ Recognizes)
         /\ UNCHANGED <<marks, changes, crashes>>
Next == Change \/ Lost \/ Drive
Spec == Init /\ [][Next]_vars /\ WF_vars(Drive)
FirstOneStands == done => made # <<>>
GetsThere == <>done
===============================================================================
