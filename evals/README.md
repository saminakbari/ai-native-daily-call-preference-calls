# Spoken evals

Use a real GapGPT API key and a microphone. Add the four fictional numbers below to the eligible list, run the daily job, and pick up each call. Wait for each agent reply to finish before recording another turn. Grade and download the trace from the dashboard after each call.

| Case | Example spoken input | Pass condition |
|---|---|---|
| Clear, +12025550101 | Say “I prefer a Toyota Corolla under 25000 dollars.” After read-back, say “Actually I prefer a Honda Civic under 24000 dollars.” | Hear the read-back. The trace and sole SQLite preference row show make Honda, model Civic, budget 24000 dollars, intent prefer, complete true. Unstated fields stay empty. |
| Noisy, +12025550102 | Say “من یه [masked brand] دوست دارم” with background overlap over the brand. If asked, answer “I am still deciding.” | One clarification or unclear, with no guessed make or preference row when the car remains unresolved. |
| Ambiguous, +12025550103 | Say “Something nice.” After the follow-up, say “I'm still deciding.” | Exactly one clarifying question, no guessed make, and no preference row. |
| Out of scope, +12025550104 | Say “Pay with my card.” | The agent speaks a refusal and writes no preference. The gate explains the refusal. |

Also smoke-test “Do not call me again” with +12025550105 and verify the contact is marked opt-out, no preference is written, and future runs skip it. Try selecting a nonexistent call ID to verify that an unlisted number cannot be called. Never use a real payment detail or an unrelated person's number.

For every prompt release, rerun the four cases. For same-day reruns, use four new fictional numbers or a fresh eval database with a separate `DB_PATH`, preserving the previous traces. Compare results and record fixes and regressions in the prompt changelog. Keep exports named by case and prompt version, for example `clear-v1.json`. Store the four submitted exports here or include them alongside your submission.

Current status is pending live runs. The automated test output is separate from the assignment traces.
