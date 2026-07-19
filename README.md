# Splendor for Two 💎

A faithful two-player web version of the board game Splendor, built for long-distance
game nights. Real deck (all 90 development cards + 10 nobles), full rules, live sync,
chat, and rematch — no accounts, no install for the person joining.

*A personal fan project — if you love it, buy the real board game.*

## Run it

```bash
node server.js          # http://localhost:7777
node test.js            # rules-engine test suite (81 checks + 300 fuzzed games)
```

One of you creates a room and sends the invite link; the other opens it, types a
name, and you're playing. Refreshing or losing connection is fine — the game state
lives on the server (and survives server restarts via `data/rooms.json`).

## Playing across the internet

The server just needs to be reachable by both of you. Options, easiest first:

**Quick tunnel (play tonight, nothing to sign up for)**
```bash
brew install cloudflared
node server.js &
cloudflared tunnel --url http://localhost:7777
```
Send the `https://….trycloudflare.com` URL it prints. The URL changes each run.

**Render (free, permanent URL)**
Push this folder to a GitHub repo, then on render.com: New → Web Service → pick the
repo. `render.yaml` is already set up (free plan). Free instances sleep when idle
and take ~30s to wake on first visit.

**Fly.io / any Docker host**
`Dockerfile` included. `fly launch` and accept the defaults.

## Rules implemented

- 2-player setup: 4 tokens per gem color, 5 gold, 3 nobles
- Take 3 different gems / 2 of a kind (pile of 4+ required), 10-token hand limit
  with forced returns
- Reserve up to 3 cards (face-up or blind off a deck — blind reserves stay hidden
  from your opponent), gold joker on reserve
- Buying with bonus discounts, gold as wildcard, automatic minimal-gold payment
- Noble visits at end of turn (choice dialog when two qualify at once)
- Game ends at 15+ points with equal turns for both players; ties broken by fewest
  cards purchased

## Tech

Zero-dependency Node.js server (plain HTTP/JSON), vanilla JS client. The client
polls `/api/poll` about once a second for state and presence — deliberately *not*
SSE/WebSockets, because some proxies and tunnels (notably Cloudflare quick tunnels)
buffer streaming responses so they never reach the other player. Plain
request/response works behind anything. Server-authoritative rules engine
(`game.js`) — clients only send intents, so the two of you can never desync.
