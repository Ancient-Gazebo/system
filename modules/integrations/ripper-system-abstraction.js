/**
 * Ripper's System Abstraction (the library behind Simple Quest's shops, loot and containers) knows this system, but reads
 * a character's money from the old `system.stats.credits.value`, which has been 0 since the money moved to
 * `system.currency` (Glass and any GM-added denominations). Its own API lets a document type say where its coins are, so
 * the character types are registered here. Its single "credits" coin then means the default currency.
 *
 * A GM who mapped the coins by hand in that module's own configuration is left alone. Nothing happens without the module.
 */
import CurrencyManager from "../helpers/currency.js";

const MODULE = "ripper-system-abstraction";
const TYPES = ["character", "minion", "rival", "nemesis"];

export const actorWallet = {
  get: (actor) => {
    const amounts = CurrencyManager.getCurrencies(actor);
    return "credits" in amounts ? amounts : { ...amounts, credits: CurrencyManager.getBalance(actor) };
  },
  set: (actor, amounts) => Object.fromEntries(Object.entries(amounts).map(([id, amount]) =>
    [`system.currency.${CurrencyManager.resolveDenomination(id)}`, Math.max(0, Math.trunc(Number(amount) || 0))])),
};

export function registerRipperAbstractionShim() {
  // called at that module's ready, once it has loaded its settings for this system
  Hooks.once(`${MODULE}.registerRequirements`, () => {
    try {
      const api = game.modules.get(MODULE)?.API;
      if (typeof api?.currency?.registerWallet !== "function") return;
      if (api.config?.get?.()?.currency?.denominations?.length) return;
      for (const type of TYPES) api.currency.registerWallet("Actor", type, actorWallet);
    } catch (e) {
      CONFIG.logger?.warn?.(`Could not point ${MODULE} at the system's currency: ${e}`);
    }
  });
}
