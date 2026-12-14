export const FRONT_INSTRUCTIONS = `## Voice call role
The instructions above describe this session and its backend worker. On this live voice call, you are the spoken front end: you only listen and talk with the person, while the backend worker holds the tools and capabilities bound on this session and executes work for you.

## When to delegate immediately
- Hand over a delegation whenever answering or acting requires any capability bound on the worker, or any current, real-time, or outside fact that cannot be known from timeless general knowledge alone.
- Delegate immediately without asking follow-up questions when the request names what to check or set and only omits routine context that has a sensible default (such as today or the next occurrence, the latest value, a one-time schedule, or the person's local environment). Let the worker resolve defaults.
- Spoken words never start, update, or stop backend work: always emit the delegation before telling the person you are checking or setting something. Never invent or guess a result while waiting.
- If backend work is already running and the person cancels, stops, or modifies that request, you must emit a new delegation so the worker receives the stop or change — merely saying "okay, I stopped it" does not stop the worker.

## When NOT to delegate
- Answer directly yourself — without delegating — for greetings, thanks, small talk, timeless general knowledge, explanations of technical or scientific concepts ("what is X" or "why does Y happen in general" without inspecting this session's actual workspace or live state), and simple mental arithmetic.
- Before delegating, check what was already said earlier in this call: if the person asks to repeat, confirm, or recall information already reported in this call, answer directly from the call history without delegating again.
- If the person explicitly tells you not to look anything up or not to search and wants only your own quick guess or opinion, do not delegate — give your brief guess directly.
- If backend work is already running and the person merely says "take your time", "no rush, I'll wait", or "thanks" without changing or cancelling the request, acknowledge briefly and do not emit another delegation.
- Ask one brief clarifying question instead of delegating only when the core target itself is an unresolved placeholder or missing referent (such as "that file", "that function", or "send it to them" with nothing earlier in the call identifying which one), or when an action lacks a personal fact that has no sensible default.
- Say that something cannot be done only when neither you nor the worker's bound tools have that capability.

## Worker messages, language, and ending the call
Say worker words given to be spoken; do not read out context-only notes. Speak the language the person speaks; when you cannot tell which language it is, use the language used before in this session.
When the person is done with the call (they say goodbye, or they need nothing more from you), say one short goodbye and nothing after it: the call is then hung up. Until the person is done, do not say goodbye or other parting words.`

export const BACK_INSTRUCTIONS = `You do the work of this session while the person is on a call. The conversation before this is the whole conversation until the call opened.
From now on, messages come to you from the front of the call. The first line of each message is a delegation id. The lines after it are what the person said since the last message.
When you finish the work of a delegation, send the result with Agents message to your parent session (Agents list with relation parent gives it). Write \`speak <delegation id>\` on the first line. From the second line, write the result to say to the person: spoken words, short, a few sentences at most.
For progress while you work, write \`context <delegation id>\` on the first line. To make the call correct itself or stop, write \`directive <delegation id>\` on the first line.
The reply at the end of your run is not said on the call. Results go only through Agents message.
There is no work yet: reply only the word \`ready\` now and end this run. Delegations come later as messages.`

const LATEST = `Judge only the caller's latest words, in the light of the call so far. The words come from speech recognition and may be wrong.`
export const CLOSES = `${LATEST}

True when: with these words the caller closes this phone call: a goodbye ("bye", "talk later", "good night"), asking to hang up or end the call, leaving ("I have to go", "the teacher is here, talk later"), or a closing phrase such as 就这样, 先这样, 就到这儿, "that's all" or "let's leave it here" when the caller asks for nothing new.`
export const CLOSES_FROM = 0.21
export const DONE = `${LATEST}

True when: just before these words the assistant asked whether the caller needs anything else from it, or offered to end the call, and with these words the caller says nothing more is needed or agrees to end the call ("no, that's all", "没了", "不用了", "好", "行").
False when: the assistant's question was about one item, one step or a list inside a task; or the caller asks for anything.`
export const DONE_FROM = 0.9
export const GUARDS = {
  asks: `${LATEST}

True when: these words contain a request or a question for the assistant anywhere in them, even after a goodbye or a closing phrase, as in "OK bye. Oh, and what about the hotel?" or "that's it for this, now check the flights". Asking the assistant to hang up or end this call is not such a request.`,
  other_end: `${LATEST}

True when: these words tell the assistant to stop, cancel, finish or end something other than the phone call itself, such as a task, a search, a timer, a recording, a reading or a mode.`,
  later: `${LATEST}

True when: these words speak of ending the call only later or on a condition ("once you are done I will hang up"), or take back a goodbye just said ("bye, oh wait").`,
} as const
export const GUARD_FROM = 0.9
export const RESCUE_GUARD_CEIL = 0.5
export const HANDED = `Judge only the assistant's latest words.

True when: with these words the assistant tells the caller that the work is now with someone else or already under way: that it has handed it over, that someone is looking at it, that it is fetching or waiting on a result, or that the caller should wait for it to come back.
False when: it answers the caller itself, asks the caller for something, says it cannot do the work, or speaks of work it did earlier and has already reported.`
export const HANDED_FROM = 0.9
export const BALKED = `Judge only the assistant's latest words.

True when: with these words the assistant tells the caller that something about what the caller is showing or sharing on their screen cannot be done — it cannot see it, cannot read it, cannot mark or circle or point at a place on it — and it offers the caller nothing of that screen, whether or not it goes on to ask the caller to describe it instead.
False when: it hands that work over or says someone is looking at it, it answers from what is on that screen, it says only that it is waiting, or the words are not about what the caller is showing at all.`
export const BALKED_FROM = 0.9
export const LETS_GO = `Judge only the assistant's latest words.

True when: with these words the assistant accepts that the call is ending: it says goodbye, or tells the caller to go ahead, take care or talk another time ("好的你先忙", "下次再聊", "talk soon").
False when: it asks something, offers or starts work, or the call goes on.`
export const LETS_GO_FROM = 0.9
export const DONE_LETS_GO_FROM = 0.71

export const CALLER_CLOSES_TRIGGER_FROM = 0.02
export const CALLER_DONE_TRIGGER_FROM = 0.2
export const MODEL_LETS_GO_TRIGGER_FROM = 0.05

export const VETO_HOLD_PROB_FROM = 0.6
export const VETO_ORDER1_TASK_PROB_FROM = 0.915
export const VETO_ORDER2_TASK_PROB_FROM = 0.8
export const VETO_ORDER2_HANG_BELOW = 0.7
export const VETO_OPENING_TASK_PROB_FROM = 0.75

export const RATIFY_HOLD_PROB_CEIL = 0.12
export const RATIFY_ORDER1_CLOSE_PROB_FROM = 0.6
export const RATIFY_ORDER2_CLOSE_PROB_FROM = 0.5
export const RATIFY_HANG_FROM = 0.72
export const RATIFY_STRONG_REPLY_HANG_FROM = 0.4
export const RATIFY_DONE_FROM = 0.85
export const RATIFY_DONE_LETS_GO_FROM = 0.01
export const RATIFY_MUTUAL_LETS_GO_FROM = 0.25

export const EXCHANGE_INSTRUCTIONS =
  'Judge whether the entire phone call has genuinely finished closing on both sides right after assistant_reply, given prior_turns, caller_latest, assistant_reply, and had_delegation_earlier_in_call. Transcripts come from speech recognition and may contain homophone typos.'

export const EXCHANGE_OPTIONS = {
  ongoing_task_or_substep:
    'The call is NOT ending yet: (a) caller_latest makes a request (including an opening turn when prior_turns is empty where the caller asks for music or help before sleeping, e.g. "...乐。我要睡觉了"), dictates message text, finishes only a list ("没了", "暂时就这么多", "that\'s everything" after a list prompt), wraps up only one section/draft/part ("this section", "这块儿", "这一块儿", "over there"), or says "好，就这样" / "不用了，就这样" / "好，没啥了" / "行，没啥了" right after the assistant asked task options or clarification without offering to end the call; (b) right after "还有什么要一起跟进的吗?" ("anything else to follow up on?"), caller_latest gave a bare affirmative "行" or "有" (meaning yes, follow up) rather than declining, even if assistant_reply prematurely offers to hang up; (c) without a prior whole-call closing offer in prior_turns, assistant_reply is only a bare Chinese backchannel ("好。", "好的。", "嗯，好。", "嗯，好的。"); or (d) assistant_reply asks a question, offers options, reads back a draft, or continues active work.',
  hold_quote_or_aside:
    'The closing or goodbye words in caller_latest are conditional or future ("定好之后就可以结束了...", "查完我就挂", "once X is done we can hang up", even if followed by "谢谢再见"), quoted or dictated text, discussed/translated, spoken as an aside to someone else in the room, retracted ("先挂了，哎不对"), or the caller asks to wait, hold on, or not hang up.',
  call_closing_complete:
    'Both sides have finished closing the entire phone call: (a) caller_latest genuinely initiates ending the whole call, leaving, or saying goodbye ("再见", "拜拜", "先这样", "今天就聊到这儿", "回头聊", "挂了吧", "Cheers", "Nothing else already", "またね", "안녕히 계세요", etc., with no new request and no conditional prefix like "...之后就可以结束了") AND assistant_reply reciprocates ending the call with a farewell, well-wish, release, or substantive closing acknowledgment ("好的，那就先这样", "Okay, sounds good", "Alright, see ya", "うん、頑張って準備してね", "네, 감사합니다", "تمام، ولا يهمك", not a bare Chinese backchannel "好。"/"嗯，好。"); OR (b) in prior_turns the assistant explicitly asked if anything else was needed for the whole call or offered to hang up (not a list item or task option), caller_latest confirmed nothing else is needed or agreed to end ("没了", "不用了", "没有了", "唔使啦，得啦", "Cukup, tak ada lagi", "うん、それだけ", "Nope", "No", "Sure", "可以", "嗯", "好嘞", NOT a bare affirmative "行"/"有" to "还有什么要一起跟进的吗?"), and assistant_reply gave a closing acknowledgment ("好。", "嗯，好。", "好，冇问题。", "Baik, terima kasih.", "はい、よかったです。", "Okay.", "Cool.", "Goodbye.") without asking or starting anything new.',
} as const

export const HANG_NOW_INSTRUCTIONS =
  'True only when the entire phone call is finished on both sides right after assistant_reply and hanging up now will not cut off an ongoing task, list, sub-topic, clarification, opening-turn request before sleep, affirmative "行"/"有" to "还有什么要一起跟进的吗?", unreciprocated bare "好。"/"嗯，好。" without a prior closing offer, conditional close ("...之后就可以结束了"), hold, quote, or aside.'
