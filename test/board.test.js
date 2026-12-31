import test from "node:test";
import assert from "node:assert/strict";
import { unstable_dev } from "wrangler";
import WebSocket from "ws";

test(
  "two players race, steal, rename and reconnect",
  { timeout: 20000 },
  async (t) => {
    const dev = await unstable_dev("src/worker.ts", {
      port: 0,
      persist: false,
      experimental: { disableExperimentalWarning: true },
    });
    const clients = [];
    t.after(async () => {
      for (const ws of clients) ws.terminate();
      await dev.stop();
    });
    const origin = "http://" + dev.address + ":" + dev.port;
    async function join(cookie = "") {
      const ws = new WebSocket(origin.replace("http", "ws") + "/live", {
        origin,
        headers: { Cookie: cookie },
      });
      clients.push(ws);
      ws.on(
        "upgrade",
        (res) => (cookie = res.headers["set-cookie"][0].split(";")[0]),
      );
      const queue = [];
      let waiter;
      ws.on("message", (raw) => {
        queue.push(JSON.parse(raw));
        waiter?.();
      });
      const read = async (type) => {
        while (true) {
          if (!queue.length) await new Promise((resolve) => (waiter = resolve));
          const data = queue.shift();
          if (!type || type === data.type) return data;
        }
      };
      const init = await read("init");
      return {
        init,
        read,
        cookie,
        send: (data) => ws.send(JSON.stringify(data)),
      };
    }
    const a = await join(),
      b = await join();
    assert.notEqual(a.init.me, b.init.me);
    assert.equal((await b.read("online")).count, 2);
    const claim = { type: "claim", i: 0, version: 0 };
    a.send(claim);
    b.send(claim);
    const first = await a.read("claim");
    assert.deepEqual(await b.read("claim"), first);
    assert.equal(first.version, 1);
    const loser = first.player.id === a.init.me ? b : a;
    assert.match((await loser.read("error")).message, /beat you/);
    loser.send({ ...claim, version: 1 });
    const steal = await loser.read("claim");
    assert.equal(steal.player.id, loser.init.me);
    assert.equal(steal.version, 2);
    loser.send({ ...claim, i: 1 });
    loser.send({ type: "rename", name: "Too soon", renameId: 42 });
    assert.match((await loser.read("error")).message, /Slow/);
    assert.deepEqual(await loser.read("error"), {
      type: "error",
      message: "Slow down a little!",
      renameId: 42,
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    loser.send({ ...claim, i: 988 });
    assert.match((await loser.read("error")).message, /Invalid tile/);
    loser.send({ type: "rename", name: "Pixel Joy" });
    assert.equal((await a.read("profile")).player.name, "Pixel Joy");
    const returning = await join(loser.cookie);
    assert.equal(returning.init.me, loser.init.me);
    assert.equal(
      returning.init.tiles.find((t) => t.i === 0).owner,
      loser.init.me,
    );
    assert.equal((await returning.read("online")).count, 2);
  },
);
