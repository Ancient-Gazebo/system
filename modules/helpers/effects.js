export default class EffectHelpers {

  // Map effects from EmbeddedCollection
  static transformEffects(originalEffect, _iterator, _effects) {
    // originalEffect is a live ActiveEffect Document. structuredClone() of a live
    // Document no longer copies the `changes` schema field on V14 (it came back
    // undefined and the forEach below threw, aborting sheet render). toObject()
    // gives a plain, mutable copy of the source data - but on V14 even that copy
    // can come back without `changes`, so read them off the live document and
    // deep-clone so the mode/key rewrites below don't mutate the document.
    let effect = originalEffect.toObject();

    // Copy properties we need from the live document
    effect.id = originalEffect.id;
    effect.parentName = originalEffect.parent.name;
    effect.active = originalEffect.active;
    effect.changes = foundry.utils.deepClone(originalEffect.changes ?? []);

    // Convert duration to a display string, from core's {value, units, ...}.
    const d = effect.duration ?? {};
    // The system tracks its own dice-status lifetimes in flags, NOT in the core
    // ActiveEffect.duration: "once" = consumed on the next check, "combat" = cleared
    // when combat ends. Those statuses leave the core duration unset (permanent), so
    // show the flag lifetime first - otherwise e.g. "Boost Next Check" reads
    // "Permanent". Read it off the live document (toObject can drop it).
    const ffgDuration = originalEffect.flags?.starwarsffg?.duration ?? effect.flags?.starwarsffg?.duration;
    if (ffgDuration === "once") {
      effect.duration = game.i18n.localize("SWFFG.Effect.Duration.NextCheck");
    } else if (ffgDuration === "forcePower") {
      effect.duration = game.i18n.localize("SWFFG.Effect.Duration.NextForcePowerCheck");
    } else if (ffgDuration === "combat") {
      effect.duration = game.i18n.localize("SWFFG.Effect.Duration.CurrentCombat");
    } else if (Number.isInteger(d.value) && d.units) {
      const unitKey = { seconds: "Seconds", rounds: "Rounds", turns: "Turns" }[d.units];
      const unitLabel = unitKey ? game.i18n.localize(`SWFFG.Effect.Duration.${unitKey}`) : d.units;
      effect.duration = `${d.value} ${unitLabel}`;
    } else {
      effect.duration = game.i18n.localize("SWFFG.Effect.Duration.Permanent");
    }

    // Update each change from this effect
    effect.changes.forEach((change, index) => {
      // The template shows `mode`; a change's kind is its string `type`.
      change.mode = change.type;

      // LStrip 'system.' for shorter keys
      if (change.key.startsWith("system.")) {
        change.key = change.key.substring(7);
      }
    });

    return effect;
  }
}