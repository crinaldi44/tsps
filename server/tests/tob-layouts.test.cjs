// Run after `yarn build`: node --test tests/tob-layouts.test.cjs
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const Layouts = require("../plugins/minigames/tob/Layouts.TheatreOfBlood");
const Tutor = require("../plugins/minigames/tob/Tutor.TheatreOfBlood");

let core;
let next = 12040;

before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core = PM.getCoreApi();
  core.ObjectDefinition.init();
  PM.emitServerStartup({});
});
after(() => PM.emitServerShutdown({}));

function actor(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const player = new Player(new PlayerSession(channel));
  player.setIndex(next++);
  player.setUsername("toblayout" + player.getIndex());
  player.setRegistered(true);
  player.setAttribute("bot-skip-persistence", true);
  player.setLocation(new core.Location(3667, 3219, 0));
  player.needsPlacement = false;
  for (const skill of core.Skill.values()) {
    player.getSkillManager().setMaxLevel(skill, 99).setCurrentLevel(skill, 99);
  }
  const messages = [];
  t.mock.method(player, "sendMessage", (message) => { messages.push(message); });
  t.mock.method(player.getPacketSender(), "sendMessage", (message) => { messages.push(message); return player.getPacketSender(); });
  t.after(() => { player.setRegistered(false); core.TaskManager.cancelTasks(player); });
  player.messages = messages;
  return player;
}

test("every wiki layout item resolves from the cache", () => {
  const layouts = Layouts._test.resolveLayouts();
  assert.equal(layouts.length, 5);
  assert.deepEqual(layouts.map((layout) => layout.name), [
    "Entry Mode", "Learner/Void", "Melee Role", "Mage/Freezer Role", "Range Role",
  ]);
  for (const layout of layouts) {
    assert.ok(layout.icon > 0, layout.name);
    assert.equal(layout.inventory.length <= 28, true, layout.name);
    for (const item of [...layout.equipment, ...layout.inventory, ...layout.pouch]) {
      assert.ok(item.id > 0, `${layout.name} ${item.name}`);
    }
  }
});

test("the layouts interface has one box per wiki kit", () => {
  const definition = Layouts._test;
  assert.equal(definition.BOX_UIDS.length, 5);
  assert.equal(definition.GROUP_ID, 30025);
  assert.equal(definition.COMPONENT.SELECT_START, 70);
});

test("an Ironman cannot open or load a layout", (t) => {
  const player = actor(t);
  player.setAttribute("ironman:mode", "ironman");
  assert.equal(Layouts._test.open(player), true);
  assert.equal(player.messages.at(-1), Layouts._test.IRONMAN_MESSAGE);
  const layout = Layouts._test.resolveLayouts()[0];
  assert.equal(Layouts._test.applyLayout(player, layout), false);
  assert.equal(player.getInventory().getValidItems().length, 0);
  assert.equal(player.messages.at(-1), Layouts._test.IRONMAN_MESSAGE);
});

test("loading a layout spawns the kit and banks what was carried", (t) => {
  const player = actor(t);
  player.setAttribute("quest.monkey_madness_i.stage", 9);
  player.setAttribute("quest.lost_city.stage", 6);
  const layout = Layouts._test.resolveLayouts().find((entry) => entry.id === "entry");
  player.getInventory().addItem(new core.Item(379, 1));
  assert.equal(Layouts._test.applyLayout(player, layout), true, player.messages.join(" | "));
  assert.equal(player.getEquipment().getItems()[core.Equipment.HEAD_SLOT].getId(), Layouts._test.itemIdByName("Void melee helm"));
  assert.equal(player.getInventory().contains(Layouts._test.itemIdByName("Rune pouch")), true);
  assert.equal(player.getInventory().contains(379), false);
  assert.equal(player.getBank(core.Bank.getTabForItem(player, 379)).contains(379), true);
  assert.equal(player.getInventory().getValidItems().some((item) => item.isPresetItem?.()), false);
  assert.equal(player.getEquipment().getItems().some((item) => item?.isPresetItem?.()), false);
});

test("the Theatre Tutor opens the layouts interface", (t) => {
  const player = actor(t);
  const npc = core.CacheDefinitions.getNpc(Tutor._test.NPC_ID);
  assert.equal(npc?.name, Tutor._test.NPC_NAME);
  assert.deepEqual((npc.actions ?? []).filter(Boolean), ["Talk-to", "Quick-layout"]);
  const started = [];
  t.mock.method(player.getDialogueManager(), "startDialogues", (chain) => { started.push(chain); });
  assert.equal(Tutor._test.talkTo({ player, npcId: Tutor._test.NPC_ID }), true);
  assert.equal(started.length, 1);
  assert.equal(Tutor._test.quickLayout({ player }), true);
  assert.equal(player.getInterfaceId(), Layouts._test.GROUP_ID);
});
