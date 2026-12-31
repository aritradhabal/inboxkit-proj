import test from "node:test";
import assert from "node:assert/strict";
import { unstable_dev } from "wrangler";
import { chromium } from "playwright";

async function checkBoard(page, notice, index) {
  await page.locator("body.ready").waitFor();
  assert.equal(await page.locator("#live").textContent(), "Live");
  assert.equal(await page.locator("#notice").textContent(), notice);
  assert.deepEqual(
    await page.locator('.tile[tabindex="0"]').evaluateAll((tiles) =>
      tiles.map((tile) => Number(tile.dataset.index)),
    ),
    [index],
  );
}

async function reconnect(page, index, whileOffline) {
  // Read the short offline state in the close event, after the app's handler.
  const offline = await page.evaluate(() => {
    const socket = window.testSocket;
    return new Promise((resolve) => {
      socket.addEventListener("close", () => {
        resolve({
          ready: document.body.classList.contains("ready"),
          live: document.querySelector("#live").textContent,
          notice: document.querySelector("#notice").textContent,
        });
      });
      socket.close();
    });
  });
  assert.deepEqual(offline, {
    ready: false,
    live: "Offline",
    notice: "Connection lost. Reconnecting",
  });
  if (whileOffline) await whileOffline();
  await checkBoard(page, "Reconnected", index);
}

test("browser reconnect", { timeout: 120000 }, async (t) => {
  const dev = await unstable_dev("src/worker.ts", {
    port: 0,
    persist: false,
    experimental: { disableExperimentalWarning: true },
  });
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await dev.stop();
    }
  });
  browser = await chromium.launch();

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 980 },
  ]) {
    await t.test(`${viewport.width}×${viewport.height}`, async (t) => {
      const page = await browser.newPage({ viewport });
      t.after(() => page.close());
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      await page.addInitScript(() => {
        window.WebSocket = class extends WebSocket {
          constructor(...args) {
            super(...args);
            if (new URL(this.url).pathname !== "/live") return;
            window.testSocket = this;
            this.addEventListener("message", (event) => {
              if (!this.holdConfirmation) return;
              const data = JSON.parse(event.data);
              if (data.type === "renamed") {
                event.stopImmediatePropagation();
                window.heldRename = data;
                this.holdConfirmation = false;
              }
            });
          }
        };
      });
      await page.goto(`http://${dev.address}:${dev.port}/`);
      await checkBoard(page, "Connected", 0);

      await page.getByRole("button", { name: "Edit name" }).click();
      const input = await page.locator("#rename input").elementHandle();
      const focused = (el) => el === document.activeElement;
      assert.ok(await input.evaluate(focused));
      const draft = "Pixel " + viewport.width;
      const status = page.locator("#renameStatus");
      const save = page.getByRole("button", { name: "Save name" });
      assert.equal(await status.getAttribute("aria-atomic"), "true");

      // Exercise server validation independently of the browser's input pattern.
      await input.evaluate((el) => { el.form.noValidate = true; });
      await input.fill("Invalid!");
      await save.click();
      await status.filter({ hasText: "Name not saved" }).waitFor();
      assert.equal(await input.inputValue(), "Invalid!");
      assert.ok(await input.isEditable());
      await input.evaluate((el) => { el.form.noValidate = false; });
      await input.fill(draft);

      // Let the profile broadcast through but lose the private confirmation.
      await page.evaluate(() => {
        window.testSocket.holdConfirmation = true;
      });
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => window.heldRename);
      assert.equal(await page.locator("#rename").getAttribute("aria-busy"), "true");
      await page.evaluate(() => {
        const deliver = (data) => window.testSocket.dispatchEvent(
          new MessageEvent("message", { data: JSON.stringify(data) }),
        );
        deliver({ type: "error", message: "Already yours!" });
        const staleId = window.heldRename.renameId - 1;
        deliver({ type: "error", renameId: staleId, message: "Stale" });
        deliver({ type: "renamed", renameId: staleId });
        deliver({
          type: "profile",
          player: { id: 9999, name: "Other", color: "#ff70b4" },
        });
      });
      assert.ok(await input.evaluate(focused));
      assert.equal(await input.inputValue(), draft);
      assert.equal(await save.getAttribute("aria-disabled"), "true");
      assert.match(await status.textContent(), /Saving/);

      // Hold the retry timer while the real socket closes and the user saves.
      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 1000);

      await reconnect(page, 0, async () => {
        assert.ok(await input.isEditable());
        await page.keyboard.press("Enter");
        assert.ok(await page.locator("#rename").isVisible(), "Draft dialog closed");
        assert.equal(await input.inputValue(), draft);
        assert.match(await status.textContent(), /offline/i);
        await page.clock.resume();
      });
      assert.equal(await page.locator("#rename").getAttribute("aria-busy"), "false");
      assert.ok(await input.evaluate(focused), "Edit name lost focus");

      assert.equal(await input.inputValue(), draft);
      assert.match(await status.textContent(), /Save name/);
      if (viewport.width === 1440) await save.click();
      else await page.keyboard.press("Enter");
      await page.locator("#modal").waitFor({ state: "hidden" });
      await page.locator("#name").filter({ hasText: draft }).waitFor();

      const tile = page.locator('.tile[data-index="19"]');
      await tile.focus();
      const original = await tile.elementHandle();
      assert.ok(await original.evaluate(focused));
      await reconnect(page, 19);
      assert.equal(await page.locator("#name").textContent(), draft);
      assert.equal(await original.evaluate((el) => el.isConnected), false);
      assert.ok(await tile.evaluate(focused), "Replacement tile lost focus");
      assert.deepEqual(errors, []);
    });
  }
});
