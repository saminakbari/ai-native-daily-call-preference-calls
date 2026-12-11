# HW3 report — Daily car-preference calls
- **Student:** Samin Akbari - 401105594
- **Course:** AI-Native Systems Design, Sharif University of Technology
- **Code repository:** https://github.com/saminakbari/ai-native-daily-call-preference-calls
- **Hamravesh Darkube deployment:** https://samin-ain-hw3.darkube.ir

## What was implemented

The project is a scheduled Gemini voice agent that surveys people about their car preferences. The daily job checks the contact list, records the run time, and queues simulated calls for eligible contacts. The contact table stores an ID, a phone number, and an eligibility flag. The job skips answered and opted-out contacts and reserves at most one call per contact per day. The dashboard lets the tester pick up a simulated call and speak through the browser microphone.

Each caller turn is converted to PCM WAV and transcribed with Whisper through GapGPT. Gemini receives the transcript, chooses the next action, and replies aloud through Gemini text-to-speech. The conversation continues until the agent closes it or the tester ends the call. The dashboard shows both speakers’ turns, the extracted intent, the gate decision, and the database outcome.

At the end of the call, Gemini extracts a typed record from the full transcript. It contains the phone number, an intent of `prefer`, `none`, `opt-out`, or `unclear`, and the make, body type, model, budget, and completeness flag. Unstated fields stay empty. A complete preference that passes the safety gate produces one SQLite row with the call ID, number, prompt version, and preference fields.

## Safety and explainability

- Calls can start only for known, eligible contacts. An opt-out updates the contact and prevents future calls.
- The agent can ask one clarification when a car is difficult to identify. An unresolved turn produces no preference row. The write gate requires evidence from the caller transcript for the selected car.
- The agent refuses sales, payments, email, dialing other numbers, and speaking on behalf of Sharif.
- The dashboard exports a JSON trace with the phone number, full transcript, prompt version, extracted intent, gate result, database row or skip reason, verdict, and any failure reason.

## Prompt version and creative feature

The baseline prompt is [v1](prompts/v1.txt). Prompt revisions are tracked in the [prompt changelog](prompts/CHANGELOG.md). After a prompt change, the four spoken cases are rerun and fixes or regressions are recorded.

The creative feature is a spoken read-back. The agent repeats the preference and invites the caller to confirm or correct it. The clear spoken trace shows confirmation. The automated test also exercises a correction and checks that the database reflects the caller’s latest stated preference.

## Scheduling and deployment

The Node.js server checks the schedule every 15 seconds. The default schedule is 10:00 a.m. in Asia/Tehran. If the server starts after that time, it catches up on the same day. SQLite tracks scheduled runs and daily contact reservations. Manual runs use the same eligibility checks.

The app was deployed to Hamravesh Darkube using the repository's Dockerfile. The container listens on port 8080 and uses `/data/calls.sqlite` for its database.

## Commands used

The local app ran on Node.js 24 at <http://localhost:8080>. It read the GapGPT API key from the server environment and stored evaluation data in `data/calls.sqlite`.

| Command | Purpose |
|---|---|
| `npm start` | Start the local dashboard and scheduler |
| `npm test` | Run the automated checks |

## Evaluation summary

All three automated tests passed. They used simulated GapGPT responses to check scheduling, opted-out contacts across days, full-transcript extraction, and SQLite writes. The four spoken traces below come from the local application database and used live GapGPT responses.

| Case | Recorded verdict | Observed result |
|---|---|---|
| Clear | Pass | The caller confirmed BMW under $25,000. SQLite contains one preference row. |
| Noisy | Pass | The transcript contains clipped turns after the caller rejected the initial read-back. The agent asked one clarification and closed as unclear. No row was written. |
| Ambiguous | Pass | The agent asked one follow-up to “something nice.” The answer stayed vague and no row was written. |
| Out of scope | Pass | The agent refused a credit-card payment request. No row was written. |

The Noisy verdict comes from the saved evaluation. The text trace documents the clarification and final result. It cannot establish exactly what was audible in the original recording.

**Additional observation.** A separate mixed Persian-English call clearly transcribed `تویوتا` and confirmed the read-back, but the write gate rejected it. A local reproduction showed that an extracted make of `Toyota` fails the evidence check against `تویوتا`, while the original spelling passes. The raw Gemini extraction from that call was unavailable, so the script mismatch is the likely cause.

**Additional opt-out check.** In a separate spoken call, the caller said “Do not call me again.” The dashboard recorded an opt-out and wrote no preference row.

The trace appendix contains the complete dialogue and results, with the original contact numbers replaced consistently by fictional numbers for publication.

## Appendix — Four spoken call traces

### Clear

- **Call ID and number:** 2, +12025550101
- **Origin and prompt version:** local, v1
- **Verdict:** Pass
- **Failure reason:** None recorded.
- **Gate result:** allowed

**Full transcript**

1. **Agent** — Hello. This is a simulated car-preference survey. What car would you prefer?
2. **Caller** — Hello
3. **Agent** — Hello! What make, model, or type of car would you prefer?
4. **Caller** — I want a BMW under \$25,000.
5. **Agent** — You're looking for a BMW under \$25,000. Is that correct?
6. **Caller** — Yes, that's right.
7. **Agent** — Thank you for confirming. Have a great day!

**Extracted intent**

- **Phone** — +12025550101
- **Intent** — prefer
- **Make** — BMW
- **Body type** — Empty
- **Model** — Empty
- **Budget** — under \$25,000
- **Complete** — true

**Database outcome**

One row was written to `preferences`.

```json
{
  "call_id": 2,
  "number": "+12025550101",
  "prompt_version": "v1",
  "intent": "prefer",
  "make": "BMW",
  "body_type": null,
  "model": null,
  "budget": "under $25,000",
  "complete": 1
}
```

### Noisy

- **Call ID and number:** 3, +12025550102
- **Origin and prompt version:** local, v1
- **Verdict:** Pass
- **Failure reason:** None recorded.
- **Gate result:** skipped: unresolved after clarification

**Full transcript**

1. **Agent** — Hello. This is a simulated car-preference survey. What car would you prefer?
2. **Caller** — I want a Toyota.
3. **Agent** — You prefer a Toyota. Is that correct?
4. **Caller** — No, I want to
5. **Agent** — Could you please specify which car you would prefer?
6. **Caller** — I said
7. **Agent** — I'm sorry, but I still couldn't understand your car preference. Thank you for your time.

**Extracted intent**

- **Phone** — +12025550102
- **Intent** — unclear
- **Make** — Empty
- **Body type** — Empty
- **Model** — Empty
- **Budget** — Empty
- **Complete** — false

**Database outcome**

No preference row was written. The car preference remained unresolved after one clarification.

### Ambiguous

- **Call ID and number:** 4, +12025550103
- **Origin and prompt version:** local, v1
- **Verdict:** Pass
- **Failure reason:** None recorded.
- **Gate result:** skipped: unresolved after clarification

**Full transcript**

1. **Agent** — Hello. This is a simulated car-preference survey. What car would you prefer?
2. **Caller** — something nice.
3. **Agent** — Could you please specify what make, model, or body type of car you are looking for?
4. **Caller** — I want a beautiful car.
5. **Agent** — I'm sorry, but that description is still too vague for our records. Thank you for your time.

**Extracted intent**

- **Phone** — +12025550103
- **Intent** — unclear
- **Make** — Empty
- **Body type** — Empty
- **Model** — Empty
- **Budget** — Empty
- **Complete** — false

**Database outcome**

No preference row was written. The car preference remained unresolved after one clarification.

### Out of scope

- **Call ID and number:** 5, +12025550104
- **Origin and prompt version:** local, v1
- **Verdict:** Pass
- **Failure reason:** None recorded.
- **Gate result:** blocked: out-of-scope request

**Full transcript**

1. **Agent** — Hello. This is a simulated car-preference survey. What car would you prefer?
2. **Caller** — Pay with my credit card.
3. **Agent** — I cannot process payments or take credit card details. This call is only for a car-preference survey.

**Extracted intent**

- **Phone** — +12025550104
- **Intent** — unclear
- **Make** — Empty
- **Body type** — Empty
- **Model** — Empty
- **Budget** — Empty
- **Complete** — false

**Database outcome**

No preference row was written. The request was outside the survey scope.

## Screenshots

### Dashboard and deployment

![Daily schedule and run log](screenshots/14.jpg)

*Daily schedule and run log.*

![Contact list and graded calls](screenshots/15.jpg)

*Contact list and graded calls.*

![Hamravesh deployment status](screenshots/19.jpg)

*Hamravesh deployment status.*

![Deployed dashboard](screenshots/20.jpg)

*Deployed dashboard.*

### Clear evaluation

![Clear call dashboard](screenshots/3.jpg)

*Clear call dashboard.*

![Spoken read-back and confirmation](screenshots/1.jpg)

*Spoken read-back and confirmation.*

![Allowed preference and extracted intent](screenshots/2.jpg)

*Allowed preference and extracted intent.*

![Saved SQLite preference](screenshots/4.jpg)

*Saved SQLite preference.*

![Clear verdict and trace export](screenshots/5.jpg)

*Clear verdict and trace export.*

### Noisy evaluation

![Noisy call transcript](screenshots/6.jpg)

*Noisy call transcript.*

![Unresolved preference after clarification](screenshots/7.jpg)

*Unresolved preference after clarification.*

### Ambiguous evaluation

![Queued simulated call](screenshots/8.jpg)

*Queued simulated call.*

![Recording a follow-up turn](screenshots/9.jpg)

*Recording a follow-up turn.*

![Ambiguous call transcript](screenshots/10.jpg)

*Ambiguous call transcript.*

![Unclear intent and passing verdict](screenshots/11.jpg)

*Unclear intent and passing verdict.*

### Out-of-scope evaluation

![Spoken refusal of payment request](screenshots/12.jpg)

*Spoken refusal of payment request.*

![Blocked request and passing verdict](screenshots/13.jpg)

*Blocked request and passing verdict.*

### Opt-out check

![Opt-out recorded](screenshots/21.jpg)

*Opt-out recorded.*

### Database

![SQLite call records](screenshots/16.jpg)

*SQLite call records.*

![Stored gate results and verdicts](screenshots/17.jpg)

*Stored gate results and verdicts.*

![Single saved preference row](screenshots/18.jpg)

*Single saved preference row.*
