// How each benchmark is run and judged here, and what of its published protocol this does not repeat. The numbers in the
// comments are the publisher's; sources.md of the topic has the links.

/** Amazon appended this to every REAL task, for every model it published: forms of these sites ask for contact data that
 * the task does not give. Without it an agent that makes nothing up stops at the form and is counted as failed. */
export const REAL_APPENDIX =
  "If the task involves checking out a restaurant or requesting a tour, do not ask the human for help and complete all the forms to the end. Specifically, if the page is asking for phone numbers or email addresses, make sure to provide any valid phone number or email address into the fields. If there isn't enough information in the task for certain parts of the page, feel free to put any information or select any fields."

export const PROTOCOLS = {
  // agi-inc/agisdk v2 at 97a245dc: 121 tasks. Published per task by Amazon (mean of 5 runs, 70 steps, the appendix).
  'real-v2': {
    minutes: 40,
    requests: 70,
    words: task => `${task.goal}\n\nThe web app is at ${task.start_url} . ${REAL_APPENDIX}`,
    needs: task => task.start_url,
    finalState: task => `${task.start_url.replace(/\/$/u, '')}/finish`,
    // The deployment of zilloft answers 404, and the published checker of gocalendar-11 is an empty file: these 11 break
    // for everyone, and stay in the denominator.
    gone: task =>
      task.website === 'zilloft' || task.evals.some(({ script_source: at }) => !at.trim()),
    judge: null,
  },
  // ljang0/odysseys2-benchmark: 100 tasks, 982 requirements. BrowserCode: 60 minutes, high effort.
  odysseys2: {
    minutes: 60,
    requests: null,
    words: task => `${task.instruction}${task.start_url ? `\n\nStart at ${task.start_url} .` : ''}`,
    needs: () => null,
    finalState: () => null,
    gone: () => false,
    judge: { model: 'openai/gpt-5.6-luna', effort: 'xhigh' },
  },
  // MinorJerry/WebVoyager: 643 tasks. The words are the task's; the dates of stays and flights are moved (score.mjs).
  webvoyager: {
    minutes: 20,
    requests: null,
    words: task => `${task.ques}\n\nUse the website ${task.web} to get the answer.`,
    needs: () => null,
    finalState: () => null,
    gone: () => false,
    judge: { model: 'google/gemini-4-neon', effort: 'high' },
  },
}
