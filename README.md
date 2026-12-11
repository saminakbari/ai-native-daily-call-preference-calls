# Daily car-preference calls

A Gemini voice simulator for Sharif's AI-Native Systems Design HW3. The daily job starts a simulated call by placing it in the dashboard's call queue. The tester picks up in the browser, speaks through the microphone, and hears Gemini's replies. The browser does not dial the listed numbers. Use fictional numbers when evaluating.

## Run locally

Requires Node.js 24 and a current browser with a microphone. No npm dependencies are required. Create or edit the root .env file:

```dotenv
LLM_BASE_URL=https://api.gapgpt.app/v1
LLM_MODEL=gemini-3.8-flash
LLM_API_KEY=
```

Set LLM_API_KEY to your GapGPT API key, then start the app. It automatically reads .env.

```sh
npm start
```

Open <http://localhost:8080>. Add a contact, click **Run daily job now**, select a queued call and choose **Pick up simulated call**. Wait for the agent to finish speaking. Press **Record turn**, speak, and select **Stop and send**. Repeat until the agent closes the call, or choose **End call**. The result appears under the transcript. See [the spoken evaluation procedure](evals/README.md) for recording and exporting the four assignment traces.

The daily job defaults to 10:00 in Asia/Tehran and catches up on the same local date when the server starts after the scheduled time. Configure it with `DAILY_TIME` and `TIME_ZONE`. Manual and scheduled invocations share the same eligibility checks and per-contact daily reservation. The scheduler requires the app to be running. `DB_PATH` defaults to `data/calls.sqlite`.

GapGPT routes conversation and intent extraction to the model configured in LLM_MODEL. For voice, the app requests gapgpt/whisper-1 for transcription and gemini-3.8-flash-tts for WAV playback. The key stays on the server. See [GapGPT model availability](https://aigap.app/platform-v2/pricing) and [API terms](https://aigap.app/rules).

## Docker

Set `LLM_API_KEY` in `.env`, then run:

```sh
docker build -t hw3-car-calls .
docker run --rm --name hw3-car-calls --env-file .env -p 127.0.0.1:8080:8080 -v hw3-call-data:/data hw3-car-calls
```

Visit <http://localhost:8080>. The dashboard opens without a login. The named volume retains SQLite data after you replace the container.

## Hamravesh deployment

1. In Hamravesh Darkube, create an app from the Git repository using the root `Dockerfile`. If your project deploys from a registry, build this Dockerfile, push its image to your registry, and choose that image as the app source.
2. Run one replica and disable scale-to-zero so the scheduler keeps running. Route the app's public HTTPS address to container port `8080`. Use `GET /health` as the HTTP health check.
3. Attach persistent storage at `/data` with write access for the image's `node` user (UID 1000). Keep the database path `/data/calls.sqlite`. Verify that a test contact survives a restart. Avoid mounting the same SQLite database into multiple app replicas.
4. Set `LLM_API_KEY` as a runtime secret. Set LLM_BASE_URL and LLM_MODEL to the values above. Set `TRACE_ORIGIN=Hamravesh`, and optionally configure `DAILY_TIME` and `TIME_ZONE`. Keep the API key out of Git and out of the public URL.
5. Check the health endpoint, open the dashboard over HTTPS, and pick up a simulated call to verify Gemini connectivity plus microphone and playback. If Gemini access from the deployment is blocked, generate the four spoken traces locally with Gemini access and explain the actual network or VPN limitation in the submission. Share the public HTTPS address if deployed. Anyone with access to the site can place simulated calls and view transcripts, so use fictional numbers and test conversations.

## Verification and submission

Run `npm test` for local checks of scheduling, full-transcript extraction input, safety, and SQLite writes. These checks use controlled GapGPT responses. Use the dashboard with a real GapGPT key for the four required spoken traces. Each downloaded trace includes the number, conversation with both speakers, prompt version, intent, gate result, written SQLite row or skip reason, origin, and grading fields. Prompt changes go in [prompts/CHANGELOG.md](prompts/CHANGELOG.md).

**Creative feature.** The agent asks the caller to confirm a spoken read-back of their preference. The caller can correct an earlier answer, and Gemini extracts from the full transcript so the final record uses the correction. The clear evaluation demonstrates this by changing both the car and budget after the read-back.

Share the repository with course staff. Submit the run commands, the four real trace files, their actual origin, and the public URL if deployed. Add the reason for every failed eval.
