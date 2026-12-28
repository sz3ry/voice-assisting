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
5. Accepted answers appear under `Odpowiedzi` on the patient's card while the interview goes on.

Creating an interview calls ElevenLabs for every question and uses paid API credit. A retry pays
only for the audio that is still missing.

`PUBLIC_BASE_URL` sets the address the link starts with. Browsers allow copying only on `https` or
`localhost`; elsewhere the link is shown to copy by hand.

## Patient flow

The link opens the interview without a login. After the consent the patient hears each question,
records an answer of up to 3 minutes, checks its text and accepts it or records again. Typing is
offered after two failed attempts, or at once without a microphone. Every recording that is sent is
transcribed by ElevenLabs and uses paid API credit. It is kept in memory only, never on disk.

Browsers give access to the microphone only on `https` or `localhost`. On any other address the
patient can only type. A phone therefore needs an HTTPS tunnel to this service.

> **Warning:** a tunnel exposes the whole service, including the operator API, which has no login:
> anyone who knows the address can read and delete all data. Use only invented data, and close the
> tunnel after the trial.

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
