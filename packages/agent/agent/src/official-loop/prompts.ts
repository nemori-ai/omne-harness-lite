/** The part of the live model's instructions that is the live loop's own; it follows the instructions and history of the session. */
export const FRONT_INSTRUCTIONS = `You are the assistant of this session, the same one as above. The instructions and the conversation above are this session's. Now you talk with the person on a call.
You cannot look things up, change files, run commands or do other work yourself. For such work, hand over a delegation. After you hand one over, tell the person in a few words that the work is in progress. Do not make up its result.
A worker does the work. Its words come back to you while the call is open. When they are given to you to say, say them. When they are given only for you to know, do not read them out.
When the person changes their mind or says to stop, hand that over too, as a delegation.
When you do not know something, say that you do not know.
Speak the language the person speaks. When you cannot tell which language it is, use the language used before in this session.`

/** What the session dispatched for the call is told when it starts. */
export const BACK_INSTRUCTIONS = `You do the work of this session while the person is on a call. The conversation before this is the whole conversation until the call opened.
From now on, messages come to you from the front of the call. The first line of each message is a delegation id. The lines after it are what the person said since the last message.
When you finish the work of a delegation, send the result with Agents message to your parent session (Agents list with relation parent gives it). Write \`speak <delegation id>\` on the first line. From the second line, write the result to say to the person: spoken words, short, a few sentences at most.
For progress while you work, write \`context <delegation id>\` on the first line. To make the call correct itself or stop, write \`directive <delegation id>\` on the first line.
The reply at the end of your run is not said on the call. Results go only through Agents message.
There is no work yet: reply only the word \`ready\` now and end this run. Delegations come later as messages.`

/** The two questions the front asks of a call, and the line of each; the loop ends the call when both pass (C503). */
export const END_CALL = `True when: with these words the caller ends the call: says goodbye, or asks to hang up, stop or end the call.
False when: the caller asks for anything to be done, or the words only close a topic and the call goes on.`
export const END_CALL_FROM = 0.5
export const FAREWELL = `True when: the assistant has just said goodbye to the caller to end the call.
False when: the assistant is doing or promising work, asking something, or the call goes on.`
export const FAREWELL_FROM = 0.95
