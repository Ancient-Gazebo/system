/**
 * The chat message mode for a legacy roll mode ("gmroll" ...), which the system's own options still use.
 * Core has the same map as a private method of Roll, there only until V16.
 */
export function messageModeOf(rollMode) {
  if (!rollMode || rollMode === "roll") return game.settings.get("core", "messageMode");
  return { publicroll: "public", gmroll: "gm", blindroll: "blind", selfroll: "self" }[rollMode] ?? rollMode;
}
