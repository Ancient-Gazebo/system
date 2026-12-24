/**
 * Monk's Combat Details compatibility shim.
 *
 * With its client setting "Remember Previous" on (the default), the module's `updateCombat` handler reads
 * `combat.combatant.token.getFlag(...)` for a GM at every turn. An initiative slot need not have a token: an extra
 * slot, or the slot left behind by a deleted token, has none, and the handler threw ("Cannot read properties of null
 * (reading 'getFlag')"). It stopped there, so that turn also lost whatever the module does further down (its round
 * markers, turn sounds, scrolling the tracker).
 *
 * The module already leaves its own placeholder combatants out of remembering targets. The shim finds the handler and,
 * for a turn with no token, shows it the Combat with its combatant marked as such a placeholder. Every other turn goes
 * through untouched.
 *
 * Soft dependency: no-op when the module is absent or inactive, or when its handler cannot be recognised (a release
 * that restructured it).
 */

const MODULE_ID = "monks-combat-details";

/** Recognised by what it handles, which survives a rename or a move. */
function isTurnHandler(fn) {
  const source = Function.prototype.toString.call(fn);
  return source.includes("_mld_round") && source.includes("remember-previous") && source.includes("placeholder");
}

/** A document seen through a few replaced properties; methods run against the real one. */
function viewOf(document, replaced) {
  return new Proxy(document, {
    get(target, key) {
      if (Object.hasOwn(replaced, key)) return replaced[key];
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(target, key, value) {
      return Reflect.set(target, key, value, target);
    },
  });
}

function withoutToken(combat) {
  const combatant = combat.combatant;
  const getFlag = (scope, key) => (scope === MODULE_ID && key === "placeholder" ? true : combatant.getFlag(scope, key));
  return viewOf(combat, { combatant: viewOf(combatant, { getFlag }) });
}

export function registerMonksCombatDetailsShim() {
  Hooks.once("ready", () => {
    try {
      if (!game.modules.get(MODULE_ID)?.active) return;
      const entry = (Hooks.events.updateCombat ?? []).find((hooked) => typeof hooked?.fn === "function" && isTurnHandler(hooked.fn));
      if (!entry) {
        CONFIG.logger.debug("Monk's Combat Details is active but its turn handler was not recognised; skipping shim");
        return;
      }
      // core calls `entry.fn` when the hook fires, so replacing it keeps the handler's place in the order
      const original = entry.fn;
      entry.fn = function (combat, ...args) {
        const tokenless = combat?.combatant && !combat.combatant.token;
        return original.call(this, tokenless ? withoutToken(combat) : combat, ...args);
      };
      CONFIG.logger.info("Applied the Monk's Combat Details shim (turns of slots without a token)");
    } catch (err) {
      CONFIG.logger.warn(`Failed to apply the Monk's Combat Details shim: ${err}`);
    }
  });
}
