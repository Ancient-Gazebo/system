/**
 * Unlinked token fix.
 *
 * What an unlinked token has different from its actor (wounds, strain, effects, items) is kept in its `delta`. Foundry
 * stores a new token with no delta at all, and its server (seen on 14.371) then loses the FIRST change made to such a
 * token as soon as a second one comes: an NPC takes 5 wounds, gets a status, and the 5 wounds are gone from the world,
 * although everybody still sees them until the next reload.
 *
 * Fix: give an unlinked token an empty delta before anything can change it - when it is created, when it stops being
 * linked, and, for tokens placed before this fix, when the active GM opens their scene. An empty delta changes nothing.
 */

/** An unlinked token with an actor and nothing stored of its own yet. */
function needsDelta(token) {
  return !token.actorLink && Boolean(token.actorId) && !token._source.delta;
}

/** Store an empty delta on tokens that exist. `diff: false`: Foundry sees no difference and would send nothing. */
async function giveDelta(scene, tokens) {
  const updates = tokens.filter(needsDelta).map((token) => ({ _id: token.id, delta: {} }));
  if (updates.length) await scene.updateEmbeddedDocuments("Token", updates, { diff: false, render: false });
}

export function registerTokenDeltaFix() {
  const warn = (err) => CONFIG.logger?.warn?.("Token delta fix: could not prepare the tokens", err);
  Hooks.on("preCreateToken", (token) => {
    if (needsDelta(token)) token.updateSource({ delta: {} });
  });
  Hooks.on("updateToken", (token, changes, _options, userId) => {
    if (changes.actorLink === false && userId === game.user.id) giveDelta(token.parent, [token]).catch(warn);
  });
  Hooks.on("canvasReady", (canvas) => {
    if (canvas.scene && game.users.activeGM?.isSelf) giveDelta(canvas.scene, canvas.scene.tokens.contents).catch(warn);
  });
}
