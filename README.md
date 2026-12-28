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

## Checks

```bash
bun test
bun check
```

## Provider check

```bash
bun run smoke:providers
```

Calls ElevenLabs and Groq for real with a fixed, invented sentence. It uses paid API credit.
The tests never call the providers.
