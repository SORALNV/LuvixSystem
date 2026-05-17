# Local LLM Learning Method v1

This method defines how Luvix evaluates whether a task can move from API-first
handling to local handling.

## Current Phase

Luvix is in API-primary learning mode:

- API response is returned to the user.
- Local LLM receives the same prompt as a comparison task when practical.
- The comparison result is logged operationally without logging secrets.
- Routing is changed only after repeated evidence shows the local path is safe.

## Evaluation Criteria

Promote a task class toward local only when all of these are true:

- The local answer is consistently correct.
- The answer is short and does not require deep reasoning.
- The task does not require external facts unless a deterministic local tool is
  called by Luvix code.
- The task does not require image understanding.
- The task does not require code edits, system operations, or detailed debugging.
- The local response time is acceptable on Jetson Orin Nano.

Keep a task on API when any of these are true:

- The prompt asks for translation, explanation, coding, debugging, setup,
  operations, or long-form reasoning.
- The prompt includes an image.
- The prompt is ambiguous.
- The local answer is verbose, inaccurate, or misses tool requirements.
- The local model times out or fails.

## Calendar Direction

Calendar reads should be implemented as deterministic Luvix tool calls, not as
local LLM memory. The local LLM may classify intent later, but event retrieval
must come from the Google Calendar tool layer.

Calendar writes must require explicit user intent. If date/time/title is
ambiguous, ask a confirmation question before creating an event.

## Logging Guidance

The operational log may include:

- input type
- prompt length
- API duration
- local duration
- local success/failure
- local output length
- short local preview
- routing recommendation

Do not log secrets, tokens, OAuth refresh tokens, API keys, or full sensitive
personal content.
