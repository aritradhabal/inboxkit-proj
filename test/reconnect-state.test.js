import test from "node:test";
import assert from "node:assert/strict";
import { reconnectState } from "../public/reconnect-state.js";

test("reconnect state distinguishes first sync and recovery focus", () => {
  assert.deepEqual(
    reconnectState({
      hasSyncedBoard: false,
      hadTileFocus: false,
      previousIndex: 19,
      tileCount: 988,
    }),
    { notice: "Connected", nextIndex: 19, restoreFocus: false },
  );
  assert.deepEqual(
    reconnectState({
      hasSyncedBoard: true,
      hadTileFocus: false,
      previousIndex: 19,
      tileCount: 988,
    }),
    { notice: "Reconnected", nextIndex: 19, restoreFocus: false },
  );
  assert.deepEqual(
    reconnectState({
      hasSyncedBoard: true,
      hadTileFocus: true,
      previousIndex: 74,
      tileCount: 988,
    }),
    { notice: "Reconnected", nextIndex: 74, restoreFocus: true },
  );
  assert.equal(
    reconnectState({
      hasSyncedBoard: true,
      hadTileFocus: true,
      previousIndex: 988,
      tileCount: 988,
    }).nextIndex,
    0,
  );
});
