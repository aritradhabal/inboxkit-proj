import { DurableObject } from "cloudflare:workers";
import { width, height, starters, accents } from "./starter";

interface Env {
  ROOM: DurableObjectNamespace<Board>;
}

export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url);
    if (url.pathname !== "/live")
      return new Response("Not found", { status: 404 });
    if (
      req.headers.get("Upgrade") !== "websocket" ||
      req.headers.get("Origin") !== url.origin
    )
      return new Response("Expected same-origin WebSocket", { status: 403 });
    return env.ROOM.getByName("world").fetch(req);
  },
};

type Player = { id: number; name: string; color: string };
type Tile = { i: number; owner: number; version: number };
const colors = [
  "#ff70b4",
  "#29cbd1",
  "#807aff",
  "#97d544",
  "#ff7752",
  "#5292d5",
];
const names = [
  "PixelPanda",
  "MintFox",
  "NovaCat",
  "KiwiKid",
  "MangoMax",
  "SkyBug",
];

export class Board extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY, token TEXT UNIQUE, name TEXT, color TEXT, last INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS tiles (i INTEGER PRIMARY KEY, owner INTEGER, version INTEGER);`);
    if (!this.sql.exec("SELECT id FROM players LIMIT 1").toArray().length) {
      this.ctx.storage.transactionSync(() => {
        const put = (x: number, y: number, id: number) =>
          this.sql.exec(
            "INSERT INTO tiles VALUES (?, ?, 1)",
            y * width + x,
            id,
          );
        starters.forEach(([name, color, x, y, sprite], k) => {
          this.sql.exec(
            "INSERT INTO players (name,color) VALUES (?,?)",
            name,
            color,
          );
          sprite
            .trim()
            .split("\n")
            .forEach((line, row) =>
              [...line].forEach((c, col) => {
                if (c === "#") put(x + col, y + row, k + 1);
              }),
            );
        });
        for (const [k, x, y] of accents) put(x, y, k + 1);
      });
    }
  }

  fetch(req: Request) {
    const token =
      req.headers
        .get("Cookie")
        ?.match(/(?:^|; *)rush=([a-f0-9-]{36})(?:;|$)/)?.[1] ??
      crypto.randomUUID();
    let player = this.sql
      .exec<Player>("SELECT id,name,color FROM players WHERE token=?", token)
      .toArray()[0];
    if (!player) {
      const n =
        Number(this.sql.exec("SELECT max(id) AS n FROM players").one().n) -
        starters.length;
      const k = n % colors.length;
      const color =
        n < colors.length
          ? colors[k]
          : "hsl(" + Math.round((n * 137.508) % 360) + " 75% 61%)";
      player = this.sql
        .exec<Player>(
          "INSERT INTO players (token,name,color) VALUES (?,?,?) RETURNING id,name,color",
          token,
          names[k] + (n >= colors.length ? n : ""),
          color,
        )
        .one();
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(player.id);
    const players = this.sql
      .exec(
        "SELECT id,name,color FROM players WHERE id IN (SELECT owner FROM tiles) OR id=?",
        player.id,
      )
      .toArray();
    server.send(
      JSON.stringify({
        type: "init",
        width,
        height,
        players,
        me: player.id,
        starters: starters.length,
        tiles: this.sql.exec("SELECT * FROM tiles").toArray(),
      }),
    );
    this.presence();
    const secure = req.url.startsWith("https:") ? "; Secure" : "";
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: {
        "Set-Cookie":
          "rush=" +
          token +
          "; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000" +
          secure,
      },
    });
  }

  private broadcast(data: unknown) {
    const msg = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        /* already disconnected */
      }
    }
  }

  private presence() {
    const ids = new Set(
      this.ctx
        .getWebSockets()
        .filter((ws) => ws.readyState === 1)
        .map((ws) => ws.deserializeAttachment()),
    );
    this.broadcast({ type: "online", count: ids.size });
  }

  webSocketClose() {
    this.presence();
  }

  webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let renameId: number | undefined;
    const reject = (message: string) =>
      ws.send(JSON.stringify({ type: "error", message, renameId }));
    if (typeof raw !== "string" || raw.length > 256)
      return reject("Invalid message");
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return reject("Invalid JSON");
    }
    if (msg?.type === "rename" && Number.isSafeInteger(msg.renameId))
      renameId = msg.renameId;
    const id = ws.deserializeAttachment();
    const { last, ...player } = this.sql
      .exec<Player & { last: number }>(
        "SELECT id,name,color,last FROM players WHERE id=?",
        id,
      )
      .one();
    const now = Date.now();
    if (now - last < 150) return reject("Slow down a little!");
    if (msg?.type === "rename" && typeof msg.name === "string") {
      const name = msg.name.trim();
      if (!/^[\p{L}\p{N}_ -]{1,16}$/u.test(name))
        return reject("Use 1–16 letters, numbers, spaces, _ or -");
      this.sql.exec(
        "UPDATE players SET name=?,last=? WHERE id=?",
        name,
        now,
        id,
      );
      this.broadcast({ type: "profile", player: { ...player, name } });
      if (renameId !== undefined)
        ws.send(JSON.stringify({ type: "renamed", renameId }));
      return;
    }
    const { i, version } = msg ?? {};
    if (
      msg?.type !== "claim" ||
      !Number.isInteger(i) ||
      i < 0 ||
      i >= width * height
    )
      return reject("Invalid tile");
    // No await between reading the version and committing the new owner.
    const old = this.sql
      .exec<Tile>("SELECT * FROM tiles WHERE i=?", i)
      .toArray()[0];
    if ((old?.version ?? 0) !== version)
      return reject("Someone beat you to it!");
    if (old?.owner === id) return reject("Already yours!");
    this.sql.exec(
      "INSERT OR REPLACE INTO tiles VALUES (?,?,?)",
      i,
      id,
      version + 1,
    );
    this.sql.exec("UPDATE players SET last=? WHERE id=?", now, id);
    this.broadcast({ type: "claim", player, i, version: version + 1 });
  }
}
