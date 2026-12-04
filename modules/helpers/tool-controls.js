/**
 * Scene-control entry points for the table tools: Request a Roll (GM), Fear Check, Hazards and Force
 * Duel (GM), the NPC Generator (anyone who may create actors), the Character Pilot, the Relationship
 * Web, and the Range Bands toggle (each user's own rings).
 */
import RollRequestApp from "../apps/roll-request.js";
import CharacterPilot from "../apps/character-pilot.js";
import RelationshipWeb from "../apps/relationship-web.js";
import RangeBands from "./range-bands.js";
import FearCheck from "../apps/fear-check.js";
import Hazards from "./hazards.js";
import ForceDuel from "../apps/force-duel.js";
import NpcGenerator from "../apps/npc-generator.js";

/**
 * Add the tool buttons to the Token scene controls.
 *
 * Must be called during `init` / `setup`, for the same reason as registerDispositionControls:
 * SceneControls builds its control record once, on first render, before the `ready` hook.
 */
export function registerToolControls() {
  Hooks.on("getSceneControlButtons", (controls) => {
    // V13+ hands over a record keyed by control name; tolerate the legacy array shape as well.
    const tokenControl = Array.isArray(controls) ? controls.find((c) => c.name === "tokens") : controls?.tokens;
    if (!tokenControl) return;
    const add = (tool) => {
      if (Array.isArray(tokenControl.tools)) tokenControl.tools.push(tool);
      else {
        tokenControl.tools ??= {};
        tokenControl.tools[tool.name] = tool;
      }
    };

    // The system's settings are registered partway through an async init hook. On a slow load the
    // controls can be built before that has finished, and an unregistered setting throws - which
    // would drop both buttons. Treat "not registered yet" as the default, which is on.
    const enabled = (key) => {
      try {
        return game.settings.get("starwarsffg", key);
      } catch (err) {
        return true;
      }
    };

    if (game.user.isGM && enabled("enableRollRequests")) {
      add({
        name: "ffgRollRequest",
        order: 101,
        title: "SWFFG.RollRequest.Title",
        icon: "fa-solid fa-dice",
        // Buttons resolve on click instead of becoming the active tool.
        button: true,
        onChange: (event, active) => {
          if (active) RollRequestApp.open();
        },
      });
    }

    // GM tools for the scene: fear, environmental hazards, Force duels
    const gmTools = [
      ["enableFearChecks", "ffgFearCheck", 105, "SWFFG.FearCheck.Title", "fa-solid fa-face-scream", () => FearCheck.open()],
      ["enableHazards", "ffgHazards", 106, "SWFFG.Hazards.Title", "fa-solid fa-radiation", () => Hazards.open()],
      ["enableForceDuels", "ffgForceDuel", 107, "SWFFG.ForceDuel.Title", "fa-solid fa-hand-sparkles", () => ForceDuel.start()],
    ];
    for (const [setting, name, order, title, icon, open] of gmTools) {
      if (!game.user.isGM || !enabled(setting)) continue;
      add({
        name,
        order,
        title,
        icon,
        button: true,
        onChange: (event, active) => {
          if (active) open();
        },
      });
    }

    // the NPC Generator, for whoever may create actors (it also has a button in the Actors directory)
    if (enabled("enableNpcGenerator") && NpcGenerator.allowed) {
      add({
        name: "ffgNpcGenerator",
        order: 108,
        title: "SWFFG.NpcGen.Title",
        icon: "fa-solid fa-user-plus",
        button: true,
        onChange: (event, active) => {
          if (active) NpcGenerator.open();
        },
      });
    }

    if (enabled("enableCharacterPilot")) {
      add({
        name: "ffgCharacterPilot",
        order: 102,
        title: "SWFFG.Pilot.Title",
        icon: "fa-solid fa-gamepad",
        button: true,
        onChange: (event, active) => {
          if (active) CharacterPilot.open();
        },
      });
    }

    // A toggle rather than a button: it stays lit while this user's rings are shown.
    if (enabled("enableRangeBands")) RangeBands.addTool(add);

    // Only offered while the Stylish Relationship Tracker, which holds the bonds, is active.
    if (enabled("enableRelationshipWeb") && RelationshipWeb.available) {
      add({
        name: "ffgRelationshipWeb",
        order: 103,
        title: "SWFFG.RelationshipWeb.Title",
        icon: "fa-solid fa-circle-nodes",
        button: true,
        onChange: (event, active) => {
          if (active) RelationshipWeb.open();
        },
      });
    }
  });
}
