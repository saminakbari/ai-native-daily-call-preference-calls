# HW3 implementation plan

1. Build a browser-based Gemini call simulator with a daily job and an eligible-number list. Use a single Node.js process and SQLite. Reserve one simulated call per contact per local day and log scheduled and manual runs. Recheck eligibility before opening a microphone session.
2. Connect recorded microphone turns to Gemini transcription, then pass the transcript and call history to Gemini for the reply. Generate playable Gemini speech for each reply. Keep the primary model ID in source and the API key in the environment.
3. On call end, extract a typed intent from the full transcript. Use a server-side gate for blocked requests, opt-out, unresolved ambiguity, and incomplete preferences. Commit the final result and at most one preference row together.
4. Save versioned prompts and expose every call's transcript, extracted fields, gate decision, and SQLite outcome in a dashboard with downloadable traces. Provide fixtures and a spoken evaluation procedure for clear, noisy, ambiguous, and out-of-scope calls. Rerun all four after prompt changes and record regressions.
5. For the creativity credit, add a spoken read-back that invites a correction. The final extraction should use the caller's latest confirmed details. Exercise this in the clear eval.
6. Package the app with a Dockerfile and a persistent SQLite mount. Document Hamravesh deployment with HTTPS, a single replica, a runtime API key, and a health check. Document local startup and the local fallback allowed by the assignment.
7. Verify scheduling, safety, and writes with automated checks. Run and grade the four spoken calls with the real Gemini credentials before submission. Share the repo, run instructions, real traces, and the Hamravesh URL if deployed.

## Submission checklist

- [x] Supply the exact model ID and configure the Gemini key as a runtime secret.
- [ ] Run and grade the four spoken cases and save their traces.
- [ ] Deploy to Hamravesh if Gemini is reachable there, then verify the public HTTPS address and database persistence.
- [ ] Record the actual trace origin and any local Gemini/VPN limitation.
- [ ] Share the repository, commands, traces, and deployed address with course staff.
