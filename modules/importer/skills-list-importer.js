import { defaultSkillList } from "../config/ffg-skillslist.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export default class SkillListImporter extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "swffg-skilllist-importer",
    classes: ["starwarsffg", "data-import"],
    tag: "div",
    window: {
      title: "SWFFG.Importer.SkillList.Title",
      contentTag: "form",
      contentClasses: ["data-importer-window"],
    },
    position: {
      width: 385,
    },
  };

  static PARTS = {
    content: {
      root: true,
      template: "systems/starwarsffg/templates/importer/skill-list-importer.html",
    },
  };

  /** @override */
  async _prepareContext(_options) {
    $(".import-progress").addClass("import-hidden");

    if (!CONFIG?.temporary) {
      CONFIG.temporary = {};
    }

    const currentSkillTheme = await game.settings.get("starwarsffg", "skilltheme");

    const themes = CONFIG.FFG.alternateskilllists.map((list) => {
      return {
        name: list.id,
        isactive: currentSkillTheme === list.id,
        candelete: currentSkillTheme !== list.id && list.id !== "starwars" && list.id !== "genesys",
      };
    });

    return {
      cssClass: "data-importer-window",
      themes,
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const html = $(this.form);

    html.find(".reset-button").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      await game.settings.set("starwarsffg", "arraySkillList", defaultSkillList);
      await game.settings.set("starwarsffg", "skilltheme", "starwars");

      // debounce() only builds a function; it has to be called. Both reload sites here used to
      // discard it, so the page never reloaded and the new skill list only showed after a manual
      // refresh. foundry.utils.debouncedReload is core's shared, already-debounced one.
      foundry.utils.debouncedReload();

      this.close();
    });

    html.find(".fa-download").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      const target = event.currentTarget;
      const skilltheme = target.dataset.id;
      const currentSkillList = await game.settings.get("starwarsffg", "arraySkillList");

      const data = currentSkillList.find((i) => i.id === skilltheme);

      // Trigger file save procedure
      const filename = `swffg-skilltheme-${skilltheme.replace(/\s/g, "_")}.json`;
      foundry.utils.saveDataToFile(JSON.stringify(data, null, 2), "text/json", filename);
    });

    html.find(".dialog-button").on("click", async (event) => {
      try {
        event.preventDefault();
        event.stopPropagation();

        const form = html[0];
        if (!form.data.files.length) return ui.notifications.error(game.i18n.localize("SWFFG.Notifications.Import.NoFileWarning"));
        const text = await foundry.utils.readTextFromFile(form.data.files[0]);

        let currentSkillList = await game.settings.get("starwarsffg", "arraySkillList");

        const newSkillList = JSON.parse(text);
        if (!newSkillList?.id || !newSkillList.skills) throw new Error("Not a skill list: it has no id or no skills");

        Object.keys(newSkillList.skills).forEach((skill) => {
          if (!newSkillList.skills[skill].custom && !newSkillList.skills[skill].label?.includes("SWFFG.")) {
            newSkillList.skills[skill].custom = true;
          }
        });

        // Check to find if imported skill list id is already in master skilltheme list
        const skillIndex = currentSkillList.findIndex((i) => i.id === newSkillList.id);
        if (skillIndex >= 0) {
          currentSkillList[skillIndex] = newSkillList;
        } else {
          currentSkillList.push(newSkillList);
        }

        const newMasterSkillListData = currentSkillList;
        await game.settings.set("starwarsffg", "arraySkillList", newMasterSkillListData);
        foundry.utils.debouncedReload();

        this.close();
      } catch (error) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.Import.Failed"));
        CONFIG.logger.error(`Error importing the file`, error);
        this.close();
      }
    });
  }
}
