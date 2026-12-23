import { AE_MODES } from "../config/ffg-active-effect-modes.js";

/**
 * A tour shown on a temporary character: made as the tour starts, deleted as it ends (finished or left early).
 * Not deleted from `_postStep`: that also runs when the reader steps back.
 */
class TutorialActorTour extends foundry.nue.Tour {
  #originalDeactivate = null;

  /** The temporary character, while the tour runs. */
  tempActor = null;

  /** @override */
  async start() {
    if (!Actor.implementation.canUserCreate(game.user)) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Tours.NoPermission"));
      return;
    }
    await this.createActor();
    // fix for tooltips sometimes dismissing the tour
    // Store the original deactivate method and replace it with one that respects tour state
    if (!this.#originalDeactivate) {
      const original = game.tooltip.deactivate;
      this.#originalDeactivate = original;
      game.tooltip.deactivate = function (...args) {
        // Don't deactivate tooltips during the tour
        if (foundry.nue.Tour.tourInProgress) return;
        return original.apply(this, args);
      };
    }
    await super.start();
  }

  /** @override */
  async complete() {
    const result = await super.complete();
    await this._cleanUp();
    return result;
  }

  /** @override */
  exit() {
    super.exit();
    this._cleanUp();
  }

  /** Put the tooltips back and remove the temporary character with whatever the tour opened for it. */
  async _cleanUp() {
    if (this.#originalDeactivate) {
      game.tooltip.deactivate = this.#originalDeactivate;
      this.#originalDeactivate = null;
      game.tooltip.deactivate();
    }
    await closeRollDialog();
    await optionsDialog()?.close();
    const actor = this.tempActor;
    this.tempActor = null;
    if (actor && game.actors.has(actor.id)) await actor.delete();
  }

  async createActor() {
    // A tour started again while it was running
    if (this.tempActor) await this._cleanUp();
    this.tempActor = await createActor();
    this.tempActor.sheet.bringToFront();
    await delay(100);
  }
}

class CharacterTour extends TutorialActorTour {
  /** override */
  async _preStep() {
    const currentStep = this.currentStep;

    if (currentStep.id === "roll-dice") {
      await closeRollDialog();
      await this.tempActor?.update({"system.characteristics.Brawn.value": 3});
      await delay(100);
    } else if (currentStep.id === "dice-pool") {
      // render the dice roller for info about it
      this.tempActor?.sheet.element.querySelector("[data-ability=\"Athletics\"] .pure-u-6-24 .dice-pool")?.click();
      await waitFor(currentStep.selector);
    } else if (currentStep.id === "spending-xp-1") {
      await closeRollDialog();
    }

    await super._preStep();
  }
}

class EditModeTour extends TutorialActorTour {
  /** override */
  async createActor() {
    await super.createActor();
    await this.giveActorAE();
  }

  /** override */
  async _preStep() {
    const currentStep = this.currentStep;

    if (currentStep.id === "enable-edit-mode") {
      // `.click()`, not jQuery's trigger: that one does nothing to a link
      this.tempActor?.sheet.element.querySelector(".ffg-sheet-options")?.click();
      await waitFor(currentStep.selector);
    } else if (currentStep.id === "stat-changes") {
      await this.enableEditMode();
    }

    await super._preStep();
  }

  /**
   * Give the actor an AE so it can be suspended when we enable Edit Mode
   * @returns {Promise<void>}
   */
  async giveActorAE() {
    const AEData = {
      changes: [{
        key: "system.characteristics.Brawn.value",
        mode: AE_MODES.ADD,
        value: 3,
      }],
      name: "example",
      disabled: false,
    };
    await this.tempActor.createEmbeddedDocuments("ActiveEffect", [AEData]);
    await delay(100);
  }

  /**
   * Trigger Edit Mode on the actor so we can show changes with it on
   * @returns {Promise<void>}
   */
  async enableEditMode() {
    const dialog = optionsDialog()?.element;
    if (!dialog) return; // the reader pressed Accept themselves
    dialog.querySelector(EDIT_MODE_BOX).checked = true;
    dialog.querySelector("button[data-action=\"one\"]")?.click();
    await delay(300);
  }
}

/**
 * Register our tours for Foundry to see
 * @returns {Promise<void>}
 */
export async function register_system_tours() {
  try {
    game.tours.register("starwarsffg", 'character', await CharacterTour.fromJSON('/systems/starwarsffg/modules/tours/character.json'));
    game.tours.register("starwarsffg", 'edit-mode', await EditModeTour.fromJSON('/systems/starwarsffg/modules/tours/edit-mode.json'));
  } catch (error) {
    console.error("MyTour | Error registering tours: ",error);
  }
}

const EDIT_MODE_BOX = "[name=\"config.enableEditMode\"]";

const delay = (delayInMs) => {
  return new Promise(resolve => setTimeout(resolve, delayInMs));
};

/** Wait (3 seconds at most) until something matching the selector is on the page. */
async function waitFor(selector) {
  for (let i = 0; i < 60 && !document.querySelector(selector); i++) await delay(50);
  await delay(100);
}

/** The open Sheet Options dialog that holds the Edit Mode box, if any. */
function optionsDialog() {
  const id = document.querySelector(EDIT_MODE_BOX)?.closest(".application")?.id;
  return id ? foundry.applications.instances.get(id) : undefined;
}

async function closeRollDialog() {
  await foundry.applications.instances.get("roll-builder")?.close();
}

/**
 * Create an actor for showing the tour within
 * @returns {Promise<Document|Document[]|undefined>}
 */
async function createActor() {
  const tempActorData = {
    name: "Tutorial Character",
    type: "character",
  };
  const tempActor = await Actor.implementation.create(tempActorData);
  await tempActor.sheet.render(true);
  // wait for the rendering to actually finish
  while (!tempActor.sheet.rendered) await delay(5);
  return tempActor;
}
