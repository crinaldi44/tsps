"use strict";

/**
 * Theatre of Blood layouts: a native modal of the wiki's Entry Mode and Example setups.
 * Choosing a box spawns that kit. Worn and carried items go to the bank.
 * Ironmen cannot use it. Wiki: https://oldschool.runescape.wiki/w/Theatre_of_Blood/Strategies
 */
const fs = require("fs");
const path = require("path");
const { FLAG_OP1, TYPE_GRAPHIC, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");
const Raid = require("./RaidState.TheatreOfBlood");

const GROUP_ID = 30025;
const MAIN_MODAL_UID = (161 << 16) | 16;
const CLOSE_ON_INTERFACE_CLOSE_ATTRIBUTE = "interface:close-on-interface-close";
const SELECTED_ATTRIBUTE = "tob:layout";
const IRONMAN_MESSAGE = "As an Ironman, you cannot use Theatre of Blood layouts.";
const BOX_COUNT = 5;
const COMPONENT = {
  ROOT: 0, FRAME: 1, HINT: 2, DETAIL: 3, STATUS: 4,
  LOAD_LABEL: 95,
  LOAD_PIECE_START: 10,
  BOX_PIECE_START: 20,
  SELECT_START: 70, HIT_START: 75, ICON_START: 80, LABEL_START: 85, LABEL_ACTIVE_START: 90,
};
const SPRITE = {
  STONE: 297,
  RIVET: { TL: 913, TR: 914, BL: 915, BR: 916, L: 917, T: 918, R: 919, B: 920 },
};
const hidden = { hidden: true, isHidden: true };
const EQUIPMENT_SLOTS = [0, 1, 2, 3, 4, 5, 7, 9, 10, 12, 13];
const SLOT_BY_KEY = {
  head: 0, cape: 1, amulet: 2, weapon: 3, body: 4, shield: 5,
  legs: 7, hands: 9, feet: 10, ring: 12, ammo: 13,
};
const SPELLBOOKS = { normal: "NORMAL", ancient: "ANCIENT", lunar: "LUNAR", arceuus: "ARCEUUS" };
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "layouts.json"), "utf8"));
const uid = (component) => (GROUP_ID << 16) | component;
const BOX_UIDS = Array.from({ length: BOX_COUNT }, (_, index) => uid(COMPONENT.HIT_START + index));
const ICON_UIDS = Array.from({ length: BOX_COUNT }, (_, index) => uid(COMPONENT.ICON_START + index));
const LABEL_UIDS = Array.from({ length: BOX_COUNT }, (_, index) => uid(COMPONENT.LABEL_START + index));
const LABEL_ACTIVE_UIDS = Array.from({ length: BOX_COUNT }, (_, index) => uid(COMPONENT.LABEL_ACTIVE_START + index));
const SELECT_UIDS = Array.from({ length: BOX_COUNT }, (_, index) => uid(COMPONENT.SELECT_START + index));

let api = null;
let core = null;
let nameIndex = null;
let layouts = null;

function itemIdByName(name) {
  if (!nameIndex) {
    nameIndex = new Map();
    const count = core.CacheDefinitions.getBaseCounts().items;
    const tradeable = new Set();
    for (let id = 0; id < count; id++) {
      if (!core.CacheDefinitions.hasItem(id)) continue;
      const definition = core.ItemDefinition.forId(id);
      const key = definition?.getName?.()?.toLowerCase();
      if (!key || key === "null" || definition.isNoted?.()) continue;
      const isTradeable = definition.isTradeable?.() === true;
      if (nameIndex.has(key) && !isTradeable) continue;
      nameIndex.set(key, id);
      if (isTradeable) tradeable.add(key);
    }
  }
  return nameIndex.get(String(name).toLowerCase()) ?? null;
}

function parseEntry(entry) {
  if (Array.isArray(entry)) return { name: entry[0], amount: Number(entry[1]) || 1 };
  return { name: entry, amount: 1 };
}

function resolveItem(entry) {
  const { name, amount } = parseEntry(entry);
  const id = itemIdByName(name);
  if (!id) throw new Error(`[tob layouts] unknown item ${name}`);
  return { id, amount, name: core.ItemDefinition.forId(id).getName() };
}

function resolveLayouts() {
  if (layouts) return layouts;
  layouts = DATA.layouts.map((layout, index) => {
    const equipment = Object.entries(layout.equipment).map(([slot, entry]) => ({
      slot: SLOT_BY_KEY[slot],
      ...resolveItem(entry),
    }));
    const inventory = layout.inventory.map(resolveItem);
    const pouch = (layout.pouch ?? []).map((name) => resolveItem(name));
    return {
      id: layout.id,
      index,
      name: layout.name,
      spellbook: layout.spellbook,
      icon: resolveItem(layout.icon).id,
      equipment,
      inventory,
      pouch,
    };
  });
  return layouts;
}

function layoutById(id) {
  return resolveLayouts().find((layout) => layout.id === id) ?? null;
}

function selectedLayout(player) {
  return layoutById(player.getAttribute(SELECTED_ATTRIBUTE)) ?? resolveLayouts()[0];
}

function isOpen(player) {
  return player.getInterfaceId?.() === GROUP_ID;
}

function ironmanMode(player) {
  const query = { player };
  api.emitCustomEvent("ironman:mode", query);
  return query.mode && query.mode !== "none" ? query.mode : "none";
}

function isIronman(player) {
  return ironmanMode(player) !== "none";
}

function realItem(item) {
  return item && item.getId?.() > 0 && item.getAmount?.() > 0 && !item.isPresetItem?.();
}

function realBanks(player) {
  return (player.getBanks?.() ?? []).filter((bank, index) => bank && index !== core.Bank.BANK_SEARCH_TAB_INDEX);
}

function amountIn(container, id) {
  return (container?.getItems?.() ?? []).reduce((sum, item) => (
    realItem(item) && item.getId() === id ? sum + item.getAmount() : sum
  ), 0);
}

function equipmentSlotOf(itemId) {
  const wearPos = core.CacheDefinitions.getItem(itemId)?.wearPos;
  return EQUIPMENT_SLOTS.includes(wearPos) ? wearPos : -1;
}

function busyRefusal(player) {
  if (core.CombatFactory?.inCombat?.(player)) return "You can't load a Theatre of Blood layout during combat.";
  if (Raid.raidOf(player)) return "You can't load a Theatre of Blood layout inside the Theatre.";
  if (core.Wilderness?.isIn?.(player)) return "You can't load a Theatre of Blood layout in the Wilderness.";
  return null;
}

function carriedItems(player) {
  return [...player.getInventory().getCopiedItems(), ...player.getEquipment().getCopiedItems()]
    .filter(realItem)
    .map((item) => {
      item.setId(item.getDefinition().unNote());
      return item;
    });
}

function bankSpaceRefusal(player) {
  const carried = carriedItems(player);
  for (const item of carried) {
    if (api.emitCanBankItem?.(player, item) === false || item.isUnbankable?.()) {
      return `Your ${item.getDefinition?.()?.getName?.() ?? "item"} can't be sent to the bank.`;
    }
  }
  const pouchRunes = [];
  // Saved pouch runes return to the bank before the kit is spawned.
  const saved = player.getAttribute?.("rune-pouch:runes");
  if (Array.isArray(saved)) {
    for (const entry of saved) {
      const id = Number(entry?.[0]);
      const amount = Number(entry?.[1]);
      if (id > 0 && amount > 0) pouchRunes.push(new core.Item(id, amount));
    }
  }
  let free = core.Bank.freeSlots(player);
  const seen = new Set();
  for (const item of [...carried, ...pouchRunes]) {
    const stackable = item.getDefinition?.()?.isStackable?.() === true;
    const already = realBanks(player).some((bank) => amountIn(bank, item.getId()) > 0) || seen.has(item.getId());
    if (stackable && already) continue;
    if (!stackable || !already) {
      if (free <= 0) return "You don't have enough bank space for the items you are carrying.";
      free -= 1;
      seen.add(item.getId());
    }
  }
  return null;
}

function bankCarriedItems(player) {
  for (const item of carriedItems(player)) {
    player.getBank(core.Bank.getTabForItem(player, item.getId())).add(item, false);
  }
}

function spawnItem(player, piece) {
  const item = new core.Item(piece.id, piece.amount);
  api.emitCustomEvent("item:fill-charges", { player, item, handled: false });
  return item;
}

function wearRefusal(player, layout) {
  for (const piece of layout.equipment) {
    const item = new core.Item(piece.id, piece.amount);
    const slot = equipmentSlotOf(piece.id);
    if (slot < 0) return `You can't wear the ${piece.name}.`;
    const unmet = core.EquipmentRequirements.getUnmet(player, item.getDefinition());
    if (unmet) return core.EquipmentRequirements.message(unmet, `your ${piece.name}`);
    const request = { player, item, allow: true, messages: [] };
    api.emitCustomEvent("quest:can-equip", request);
    if (!request.allow) return request.messages[0] ?? `You can't wear the ${piece.name} here.`;
  }
  return null;
}

function applyLayout(player, layout) {
  if (isIronman(player)) {
    player.sendMessage(IRONMAN_MESSAGE);
    return false;
  }
  const busy = busyRefusal(player);
  if (busy) {
    player.sendMessage(busy);
    return false;
  }
  const wear = wearRefusal(player, layout);
  if (wear) {
    player.sendMessage(wear);
    return false;
  }
  const space = bankSpaceRefusal(player);
  if (space) {
    player.sendMessage(space);
    return false;
  }
  const book = core.MagicSpellbook[SPELLBOOKS[layout.spellbook] ?? "NORMAL"];
  if (!core.MagicSpellbook.changeSpellbook(player, book, false, null)) return false;

  bankCarriedItems(player);
  player.getInventory().resetItems().refreshItems();
  player.getEquipment().resetItems().refreshItems();

  for (const piece of layout.inventory) {
    player.getInventory().addItem(spawnItem(player, piece));
  }
  for (const piece of layout.equipment) {
    player.getEquipment().setItem(piece.slot, spawnItem(player, piece));
  }

  player.getInventory().refreshItems();
  player.getEquipment().refreshItems();
  api.getBonusManager?.()?.update?.(player);
  player.getUpdateFlag?.()?.flag?.(core.Flag.APPEARANCE);

  const fill = {
    player,
    spawn: true,
    runes: layout.pouch.map((rune) => ({ id: rune.id, amount: 16000 })),
    loaded: false,
  };
  api.emitCustomEvent("rune-pouch:load", fill);
  player.sendMessage(`${layout.name} layout loaded.`);
  return true;
}

function render(player) {
  const sender = player.getPacketSender();
  const selected = selectedLayout(player);
  resolveLayouts().forEach((layout, index) => {
    const lit = layout.id === selected.id;
    sender.sendInterfaceDisplayState(SELECT_UIDS[index], !lit);
    sender.sendInterfaceDisplayState(LABEL_UIDS[index], lit);
    sender.sendInterfaceDisplayState(LABEL_ACTIVE_UIDS[index], !lit);
    sender.sendItemOnInterface(ICON_UIDS[index], layout.icon, 0, 1);
  });
  sender.sendString(`${selected.name}: ${selected.spellbook} spellbook. Load spawns the kit.`, uid(COMPONENT.DETAIL));
  sender.sendString(`Selected: ${selected.name}. Load to spawn the kit.`, uid(COMPONENT.STATUS));
}

function open(player) {
  if (isIronman(player)) {
    player.sendMessage(IRONMAN_MESSAGE);
    return true;
  }
  if (!player.getAttribute(SELECTED_ATTRIBUTE)) player.setAttribute(SELECTED_ATTRIBUTE, resolveLayouts()[0].id);
  player.setInterfaceId(GROUP_ID);
  player.setAttribute(CLOSE_ON_INTERFACE_CLOSE_ATTRIBUTE, GROUP_ID);
  player.getPacketSender().sendSubInterface(MAIN_MODAL_UID, GROUP_ID, 0, {
    postScripts: [{ scriptId: 227, args: [uid(COMPONENT.FRAME), "Theatre of Blood layouts"] }],
  });
  render(player);
  return true;
}

function clickBox({ player, buttonId }) {
  if (!isOpen(player) || isIronman(player)) return false;
  const index = [BOX_UIDS, ICON_UIDS, LABEL_UIDS, LABEL_ACTIVE_UIDS].map((uids) => uids.indexOf(buttonId)).find((value) => value >= 0);
  if (index === undefined) return false;
  player.setAttribute(SELECTED_ATTRIBUTE, resolveLayouts()[index].id);
  render(player);
  return true;
}

function clickLoad({ player }) {
  if (!isOpen(player)) return false;
  applyLayout(player, selectedLayout(player));
  return true;
}

function sprite(x, y, width, height, spriteId, overrides = {}) {
  return { type: TYPE_GRAPHIC, rawX: x, rawY: y, rawWidth: width, rawHeight: height, width, height, spriteId, ...overrides };
}

function rivetButton(add, parent, start, x, y, width, height) {
  const c = 9;
  const tiled = { spriteTiling: true };
  add(start, parent, sprite(x + 1, y + 1, width - 2, height - 2, SPRITE.STONE, tiled));
  add(start + 1, parent, sprite(x, y, c, c, SPRITE.RIVET.TL));
  add(start + 2, parent, sprite(x + width - c, y, c, c, SPRITE.RIVET.TR));
  add(start + 3, parent, sprite(x, y + height - c, c, c, SPRITE.RIVET.BL));
  add(start + 4, parent, sprite(x + width - c, y + height - c, c, c, SPRITE.RIVET.BR));
  add(start + 5, parent, sprite(x, y + c, c, height - c * 2, SPRITE.RIVET.L, tiled));
  add(start + 6, parent, sprite(x + c, y, width - c * 2, c, SPRITE.RIVET.T, tiled));
  add(start + 7, parent, sprite(x + width - c, y + c, c, height - c * 2, SPRITE.RIVET.R, tiled));
  add(start + 8, parent, sprite(x + c, y + height - c, width - c * 2, c, SPRITE.RIVET.B, tiled));
}

function buildInterface() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, {
    rawWidth: 18, rawHeight: 18, widthMode: 1, heightMode: 1,
    width: 494, height: 316, xPositionMode: 1, yPositionMode: 1,
  });
  add(COMPONENT.FRAME, root, { widthMode: 1, heightMode: 1, width: 494, height: 316 });
  add(COMPONENT.HINT, root, {
    type: TYPE_TEXT, rawX: 18, rawY: 36, rawWidth: 458, rawHeight: 16, width: 458, height: 16,
    text: "Wiki Theatre of Blood setups. Load spawns the kit.",
    fontId: 494, textColor: 0xe8ded0, textShadowed: true, xTextAlignment: 1,
  });
  rivetButton(add, root, COMPONENT.LOAD_PIECE_START, 187, 232, 120, 28);
  resolveLayoutsSafe().forEach((_, index) => {
    rivetButton(add, root, COMPONENT.BOX_PIECE_START + index * 9, 18 + index * 92, 62, 86, 118);
  });
  resolveLayoutsSafe().forEach((_, index) => {
    const x = 18 + index * 92;
    add(COMPONENT.SELECT_START + index, root, {
      type: TYPE_RECTANGLE, rawX: x + 3, rawY: 65, rawWidth: 80, rawHeight: 112, width: 80, height: 112,
      filled: true, color: 0x000000, opacity: 200, noClickThrough: true,
      ...(index === 0 ? {} : hidden),
    });
    add(COMPONENT.HIT_START + index, root, {
      type: TYPE_RECTANGLE, rawX: x, rawY: 62, rawWidth: 86, rawHeight: 118, width: 86, height: 118,
      filled: true, color: 0x000000, opacity: 255, actions: ["Select"], flags: FLAG_OP1,
    });
  });
  resolveLayoutsSafe().forEach((layout, index) => {
    const x = 18 + index * 92;
    add(COMPONENT.ICON_START + index, root, {
      type: TYPE_GRAPHIC, rawX: x + 27, rawY: 74, rawWidth: 32, rawHeight: 32, width: 32, height: 32,
      itemId: layout.icon, itemQuantity: 1, itemQuantityMode: 0,
      actions: ["Select"], flags: FLAG_OP1,
    });
    add(COMPONENT.LABEL_START + index, root, {
      type: TYPE_TEXT, rawX: x + 4, rawY: 112, rawWidth: 78, rawHeight: 60, width: 78, height: 60,
      text: layout.name, fontId: 494, textColor: 0xff981f, textShadowed: true, xTextAlignment: 1,
      mouseOverColor: 0xffffff, actions: ["Select"], flags: FLAG_OP1,
      ...(index === 0 ? hidden : {}),
    });
    add(COMPONENT.LABEL_ACTIVE_START + index, root, {
      type: TYPE_TEXT, rawX: x + 4, rawY: 112, rawWidth: 78, rawHeight: 60, width: 78, height: 60,
      text: layout.name, fontId: 496, textColor: 0xffffff, textShadowed: true, xTextAlignment: 1,
      actions: ["Select"], flags: FLAG_OP1,
      ...(index === 0 ? {} : hidden),
    });
  });
  add(COMPONENT.DETAIL, root, {
    type: TYPE_TEXT, rawX: 18, rawY: 192, rawWidth: 458, rawHeight: 32, width: 458, height: 32,
    text: "", fontId: 494, textColor: 0xe8ded0, textShadowed: true, xTextAlignment: 1,
  });
  add(COMPONENT.LOAD_LABEL, root, {
    type: TYPE_TEXT, rawX: 187, rawY: 232, rawWidth: 120, rawHeight: 28, width: 120, height: 28,
    text: "Load", fontId: 496, textColor: 0xff981f, textShadowed: true, xTextAlignment: 1, yTextAlignment: 1,
    mouseOverColor: 0xffffff, actions: ["Load"], flags: FLAG_OP1,
  });
  add(COMPONENT.STATUS, root, {
    type: TYPE_TEXT, rawX: 18, rawY: 272, rawWidth: 458, rawHeight: 16, width: 458, height: 16,
    text: "Select a layout, then Load.", fontId: 494, textColor: 0xb8ab94, textShadowed: true, xTextAlignment: 1,
  });
  return { groupId: GROUP_ID, widgets };
}

/** Interface build runs at register, after the cache is up; tests may resolve later. */
function resolveLayoutsSafe() {
  try {
    return resolveLayouts();
  } catch (_error) {
    return DATA.layouts.map((layout, index) => ({ index, name: layout.name, icon: -1 }));
  }
}

module.exports = function registerLayouts(pluginApi) {
  api = pluginApi;
  core = pluginApi.core;
  api.registerCustomInterface(buildInterface());
  api.registerCommand("toblayouts", ({ player }) => open(player), api.core.PlayerRights.NONE, "Open Theatre of Blood layouts");
  api.onCustomEvent("tob:open-layouts", ({ player }) => open(player));
  api.onInterfaceActionButton([...BOX_UIDS, ...ICON_UIDS, ...LABEL_UIDS, ...LABEL_ACTIVE_UIDS], clickBox);
  api.onInterfaceActionButton([uid(COMPONENT.LOAD_LABEL)], clickLoad);
  api.onCustomEvent("interface:closed", ({ player, interfaceId }) => {
    if (interfaceId === GROUP_ID && player.getAttribute(CLOSE_ON_INTERFACE_CLOSE_ATTRIBUTE) === GROUP_ID) {
      player.setAttribute(CLOSE_ON_INTERFACE_CLOSE_ATTRIBUTE, null);
    }
  });
};

module.exports._test = {
  GROUP_ID, COMPONENT, BOX_UIDS, LABEL_UIDS, SELECTED_ATTRIBUTE, IRONMAN_MESSAGE,
  resolveLayouts, applyLayout, open, itemIdByName,
};
