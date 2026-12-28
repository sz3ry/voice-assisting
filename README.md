# telemedi-voice

Voice medical intake before a doctor's appointment. A Bun server with a Hono REST API.

> **Warning:** the operator API has no login. Keep `HOST=127.0.0.1` (the default) and do not
> expose the service to a public network.

## Setup

```bash
bun install
cp .env.example .env
```

Fill in `ELEVENLABS_API_KEY` and `GROQ_API_KEY` in `.env`. The server does not start without them.
The other variables have defaults, listed in `.env.example`.

## Run

```bash
bun dev     # reloads on changes
bun start   # production mode
```

The health check is at `GET /api/health`.

## Operator flow

1. Add a patient under `Pacjenci`.
2. On the patient's card tap `Utwórz link`, choose a question profile and adjust the questions.
   The changes apply to this interview only; profiles are edited under `Profile`.
3. The server prepares the voice for every question. When the card says `Link gotowy`, tap
   `Kopiuj link` and send the link to the patient. It works for 7 days.
4. `Anuluj wywiad` turns the link off. A failed preparation can be retried.

Creating an interview calls ElevenLabs for every question and uses paid API credit. A retry pays
only for the audio that is still missing.

The page behind the link does not exist yet. `PUBLIC_BASE_URL` sets the address the link starts with.
Browsers allow copying only on `https` or `localhost`; elsewhere the link is shown to copy by hand.

## Checks

```bash
bun run test
bun check
```

## Provider check

```bash
bun run smoke:providers
```

Calls ElevenLabs and Groq for real with a fixed, invented sentence. It uses paid API credit.
The tests never call the providers.
