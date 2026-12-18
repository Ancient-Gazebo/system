import ItemHelpers from "../helpers/item-helpers.js";
import { legacyDeletionsToOperators } from "../helpers/update-operators.js";

export default class ItemBaseFFG extends Item {
  /**
   * Every Item update (an item's own, or a parent's updateEmbeddedDocuments) enters here: the legacy
   * `-=key` deletions the sheets build are turned into V14 operators first (helpers/update-operators.js).
   * @override
   */
  static async updateDocuments(updates = [], operation = {}) {
    return super.updateDocuments(updates.map((update) => legacyDeletionsToOperators(update)), operation);
  }

  async update(data, options = {}) {
    const hasFlags = Object.keys(data).some(k => k === "flags" || k.startsWith("flags."));
    if (!hasFlags) {
      data.flags = {};
    }
    if (!Object.keys(data).includes("ownership") && typeof data.flags?.clickfromparent === "undefined" && typeof this.flags?.clickfromparent !== "undefined") {
      data.flags.clickfromparent = this.flags.clickfromparent
    }
    await super.update(ItemHelpers.normalizeDataStructure(data), options);
  }
}
