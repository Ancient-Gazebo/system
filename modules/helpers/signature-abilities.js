/**
 * Signature abilities on the actor sheets' Talents tab, as cards like the Force powers' (helpers/force-powers.js, whose
 * reading of a tree and whose styles they share). What an ability costs and asks for, its learned upgrades counted in, is
 * read from the texts by helpers/signature-text.js. What is folded open is kept on the sheet instance.
 */
import ForcePowers from "./force-powers.js";
import PopoutEditor from "../popout-editor.js";
import { readSignature } from "./signature-text.js";

const DIFFICULTIES = ["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"];
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Signature.${key}`, data) : game.i18n.localize(`SWFFG.Signature.${key}`));

export default class SignatureAbilities {
  static _state(sheet) {
    return (sheet._signatureState ??= { cards: {}, chips: {} });
  }

  /** What using it takes, as short facts. */
  static facts(spec) {
    const out = [{ icon: "clock", text: t(`Time.${spec.time}`) }];
    out.push({ icon: "circle-half-stroke", text: t(spec.destiny === 1 ? "DestinyOne" : "Destiny", { count: spec.destiny }) });
    if (spec.check) {
      const skills = spec.check.skills.join(" / ");
      out.push({ icon: "dice-d20", text: spec.check.opposed ? t("Opposed", { skills, against: spec.check.opposed }) : t("Check", { difficulty: t(`Difficulty.${DIFFICULTIES[spec.check.difficulty]}`), skills }) });
      if (spec.boost) out.push({ icon: "plus", text: t("Boost", { count: spec.boost }) });
      if (spec.removeSetback) out.push({ icon: "minus", text: t("RemoveSetback", { count: spec.removeSetback }) });
    }
    out.push({ icon: "rotate", text: t(spec.uses === 1 ? "UsesOne" : "Uses", { count: spec.uses }) });
    return out;
  }

  /** @returns {object[]} what templates/parts/actor/ffg-signatureability.html draws */
  static sheetData(sheet) {
    const items = sheet.actor.items.filter((item) => item.type === "signatureability").sort((a, b) => a.name.localeCompare(b.name));
    const state = this._state(sheet);
    return items.map((item) => {
      const [basic, ...upgrades] = ForcePowers.entries(item);
      const plain = JSON.stringify(this.facts(readSignature([basic])));
      const chosen = state.chips[item.id] ?? null;
      const chips = upgrades.map((entry) => ({
        key: entry.key,
        name: entry.name,
        rank: entry.rank > 1 ? entry.rank : null,
        // an upgrade that changes what using the ability takes, or one that changes what it does
        group: JSON.stringify(this.facts(readSignature([basic, entry]))) === plain ? "effect" : "activation",
        html: PopoutEditor.replaceDiceSymbols(entry.text),
        open: entry.key === chosen,
      }));
      return {
        id: item.id,
        name: item.name,
        open: state.cards[item.id] ?? items.length <= 2,
        html: PopoutEditor.replaceDiceSymbols(basic.text),
        facts: this.facts(readSignature([basic, ...upgrades])),
        count: game.i18n.format(`SWFFG.PowerCards.${upgrades.length === 1 ? "UpgradeOne" : "UpgradeCount"}`, { count: upgrades.length }),
        groups: ["activation", "effect"].map((group) => ({ label: t(`Group.${group}`), chips: chips.filter((chip) => chip.group === group) })).filter((entry) => entry.chips.length),
      };
    });
  }

  static activateSheet(sheet, root) {
    const state = this._state(sheet);
    for (const card of root?.querySelectorAll?.(".ffg-signatures .ffg-force-power") ?? []) {
      const id = card.dataset.itemId;
      const head = card.querySelector(".ffg-force-head");
      const toggle = (event) => {
        // the edit, refund and delete controls have handlers of their own
        if (event.target.closest(".item-control")) return;
        event.preventDefault();
        state.cards[id] = card.classList.toggle("open");
        head.setAttribute("aria-expanded", String(state.cards[id]));
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", (event) => {
        if (["Enter", " "].includes(event.key)) toggle(event);
      });
      for (const chip of card.querySelectorAll(".ffg-force-upgrade")) {
        chip.addEventListener("click", (event) => {
          event.preventDefault();
          const open = !chip.classList.contains("open");
          state.chips[id] = open ? chip.dataset.upgradeKey : null;
          for (const other of card.querySelectorAll(".ffg-force-upgrade")) {
            other.classList.toggle("open", open && other === chip);
            other.setAttribute("aria-expanded", String(open && other === chip));
          }
          for (const text of card.querySelectorAll(".ffg-force-text")) text.classList.toggle("open", text.dataset.upgradeKey === state.chips[id]);
        });
      }
      for (const send of card.querySelectorAll(".ffg-force-send")) {
        send.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          ForcePowers.sendToChat(sheet.actor, sheet.actor.items.get(id), send.closest("[data-upgrade-key]").dataset.upgradeKey);
        });
      }
    }
  }
}
