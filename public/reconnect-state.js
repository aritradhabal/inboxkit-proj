export function reconnectState({
  hasSyncedBoard,
  hadTileFocus,
  previousIndex,
  tileCount,
}) {
  const nextIndex =
    Number.isInteger(previousIndex) &&
    previousIndex >= 0 &&
    previousIndex < tileCount
      ? previousIndex
      : 0;
  return {
    notice: hasSyncedBoard ? "Reconnected" : "Connected",
    nextIndex,
    restoreFocus: hadTileFocus,
  };
}
