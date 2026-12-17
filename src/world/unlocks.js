// Part unlock contract. The shipyard palette and part dealers ask here whether the player may build a
// part. This stub unlocks everything; the universe/economy owner replaces the bodies (research,
// salvaged blueprint fragments, station tiers) keeping these exports.
export const unlocks = {
  isUnlocked(partId) { return true; },
  // Why a part is locked, for the palette tooltip, or '' when it is unlocked.
  reason(partId) { return ''; },
  // Largest part tier a station's yard can build (1 small craft .. 4 capital).
  yardTier(stationId) { return 4; },
};
