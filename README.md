# TileRush

Claim any of 988 tiles, steal territory, and climb the leaderboard. Six starter artists own the opening pixel art. They never make moves or count toward live presence.

![TileRush desktop board](assets/desktop.png)

[Mobile screenshot](assets/mobile.png)

## Run locally

Use Node.js 22 or newer and npm. No cloud login is needed for local play.

```sh
npm ci
npm run dev
```

Open http://localhost:8787 in a regular window and a private window to play as two people. Tabs in the same browser profile share a player cookie. Click or tap to claim, or navigate with arrow keys and press Enter. Zoom with + and −, drag to pan, and click the percentage to reset.

Run `npm test` to type-check and start an isolated local Worker. The integration test races two WebSocket clients, checks the losing request, steals the tile, verifies cooldown and bounds enforcement, renames a player, and reconnects with the same identity.

## Browser regression

After `npm ci`, install Chromium once and run the reconnect test.

```sh
npx playwright install chromium
npm run test:browser
```

The test starts a temporary local Wrangler instance and opens Chromium at 1440×900 and 390×980. At each size it closes the live WebSocket twice, first while editing a name and then with a tile focused. It submits a draft offline, retries the same name after recovery, and checks the connection notices, focus after the board rebuilds, and the single tile Tab stop. No separate development server is needed.

## How it works

A plain JavaScript client renders a CSS grid of buttons. A Cloudflare Worker routes same-origin WebSockets to one SQLite-backed Durable Object. This keeps the board, connections, and ordering of moves together without a separate database or message broker.

- On connection the server assigns an anonymous HttpOnly cookie and sends a snapshot. It counts distinct connected players across tabs.
- A claim carries the tile index and last observed version. The server checks bounds, a 150 ms per-player cooldown, and the version before writing. No asynchronous work interrupts the read and write. The first valid request increments the version, so competing requests for the old version fail.
- The server broadcasts each accepted change. Clients repaint the tile and derive scores from ownership. Reconnecting clients fetch a fresh snapshot with exponential retry delays.

## Trade-offs

One shared room makes conflicts easy to resolve. Every move still fans out to everyone, and each client recounts a bounded 988 tiles. Larger audiences would benefit from separate rooms. Names are cosmetic, and clearing cookies loses access to a player. The cooldown limits one identity only. Public hosting would benefit from connection limits and cleanup of abandoned profiles.

Wrangler keeps local data in `.wrangler/`. A future `npm run deploy` needs a Cloudflare account and creates a separate board with fresh starter artwork.
