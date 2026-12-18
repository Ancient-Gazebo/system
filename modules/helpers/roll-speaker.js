import RangeBands from "./range-bands.js";

/**
 * The chat speaker for a roll an actor makes, token included.
 *
 * `ChatMessage.getSpeaker({actor})` leaves the token out, and a sheet opened from the Actors
 * directory has none of its own, so a roll from it named no token (and no scene) even with the
 * character's token selected. Modules that find the roller through the speaker's token (attack
 * animations, Chat Portrait's token image, Special Ammo's weapon lookup) then found nothing.
 *
 * The token is the one the roll is known to be for (an unlinked token's sheet, a pool sent for a
 * token), named after that token as before; else the actor's token on the viewed scene, the
 * selected one first, with the card still named after the actor.
 * @param {?Actor} actor
 * @param {?TokenDocument} [token]
 * @returns {object} a ChatMessage speaker; empty when there is neither an actor nor a token
 */
export function rollSpeaker(actor, token = null) {
  if (token?.documentName === "Token") return ChatMessage.getSpeaker({ token });
  // an unlinked token's actor is that token, on whichever scene it stands
  if (actor?.isToken && actor.token) return ChatMessage.getSpeaker({ token: actor.token });
  const found = RangeBands.tokenFor(actor)?.document ?? null;
  if (found) return ChatMessage.getSpeaker({ token: found, alias: actor.name });
  return actor ? ChatMessage.getSpeaker({ actor }) : {};
}
