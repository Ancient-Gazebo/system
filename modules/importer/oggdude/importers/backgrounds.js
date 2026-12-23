import ImportHelpers from "../../import-helpers.js";

/** The files that fill the one Backgrounds compendium, the first to use a key keeping it. */
const FILES = ["Classes.xml", "Attitudes.xml", "Hooks.xml"];

export default class Backgrounds {
  static getMetaData() {
    return {
      displayName: 'Backgrounds',
      className: "Backgrounds",
      itemName: "background",
      localizationName: "SWFFG.ItemsBackgrounds",
      fileNames: FILES,
      filesAreDir: false,
      phase: 2,
    };
  }

  /**
   * The keys used by the files before this one. OggDude only keeps a key unique within its file, and an entry is
   * found again by its key: the class "The High and Mighty" and the hook "A Higher Calling" (both HIGH) overwrote
   * each other on every import.
   * @param {JSZip} zip
   * @param {string} baseKey  this file's root element ("Hooks")
   * @returns {Promise<Set<string>>}
   */
  static async _takenKeys(zip, baseKey) {
    const taken = new Set();
    for (const name of FILES.slice(0, Math.max(0, FILES.indexOf(`${baseKey}.xml`)))) {
      const file = Object.values(zip?.files ?? {}).find((entry) => entry.name.split("/").pop() === name);
      if (!file) continue;
      const xml = ImportHelpers.stringToXml(await file.async("text"));
      for (const entry of xml.documentElement?.children ?? []) {
        const key = [...entry.children].find((child) => child.tagName === "Key")?.textContent?.trim();
        if (key) taken.add(key);
      }
    }
    return taken;
  }

  static async Import(xml, zip) {
    try {
      const base = JXON.xmlToJs(xml);
      let baseKey;
      let secondaryKey;
      let backgroundType = "unknown";
      if (Object.keys(base).includes("Classes")) {
        baseKey = "Classes";
        secondaryKey = "Class";
        backgroundType = "culture";
      } else if (Object.keys(base).includes("Attitudes")) {
        baseKey = "Attitudes";
        secondaryKey = "Attitude";
        backgroundType = "attitude";
        await delay(100);
      } else if (Object.keys(base).includes("Hooks")) {
        baseKey = "Hooks";
        secondaryKey = "Hook";
        backgroundType = "hook";
        await delay(200);
      }

      const items = base[baseKey][secondaryKey];
      if (items.length) {
        let totalCount = items.length;
        let currentCount = 0;
        let pack = await ImportHelpers.getCompendiumPack("Item", `oggdude.Backgrounds`);
        CONFIG.logger.debug(`Starting Oggdude Backgrounds Import`);
        $(".import-progress.background").toggleClass("import-hidden");
        const taken = await Backgrounds._takenKeys(zip, baseKey);

        await ImportHelpers.asyncForEach(items, async (item) => {
          let data = ImportHelpers.prepareBaseObject(item, "background");

          item.Description = ImportHelpers.cleanDescription(item.Description);

          data.data = {
            type: backgroundType,
            description: item.Description,
            metadata: {
              tags: [
                "background",
                secondaryKey,
              ],
              sources: ImportHelpers.getSourcesAsArray(item?.Sources ?? item?.Source),
            },
          };

          let imgPath = await ImportHelpers.getImageFilename(zip, "Talent", "", data.flags.starwarsffg.ffgimportid);
          if (imgPath) {
            data.img = await ImportHelpers.importImage(imgPath.name, zip, pack);
          } else {
            data.img = "icons/svg/book.svg";
          }
          if (taken.has(item.Key)) data.flags.starwarsffg.ffgimportid = `${item.Key}-${backgroundType}`;

          await ImportHelpers.addImportItemToCompendium("Item", data, pack);

          currentCount += 1;

          $(".background .import-progress-bar").width(
            `${Math.trunc((currentCount / totalCount) * 100)}%`
          ).html(
            `<span>${Math.trunc((currentCount / totalCount) * 100)}%</span>`
          );

        });


      }
    } catch (err) {
      CONFIG.logger.error(`Error importing background record : `, err);
    }
    CONFIG.logger.debug(`Completed Oggdude Background Import`);
  }
}

const delay = (delayInMs) => {
  return new Promise(resolve => setTimeout(resolve, delayInMs));
};
