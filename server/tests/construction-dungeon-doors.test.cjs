// Run after a build: node --test tests/construction-dungeon-doors.test.cjs
// POH dungeon doors swing to the recorded open tiles and faces, play synth 81, and Close
// puts the shut leaves back (rsprox.net 2885 ticks 706-708 and 768, 1651-1654). A cage door
// leaves an inviswall on the shut tile and closes itself two ticks later (2877 ticks 8977-8979,
// 2885 ticks 5030-5032). Real engine: every plugin, a real Player, a real house instance.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

let core, C, House, Instance;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PM.getCoreApi();
  core.ObjectDefinition.init();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core.RegionManager.init();
  PM.emitServerStartup({});
  C = core.CacheDefinitions;
  House = require("../plugins/skills/construction/House.Construction");
  Instance = require("../plugins/skills/construction/Instance.Construction");
});
after(() => PM.emitServerShutdown({}));

let nextIndex = 7801;
function player(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.getSession().setPlayer?.(p);
  p.setUsername(`dungdoor${nextIndex++}`);
  p.setAttribute("bot-skip-persistence", true);
  assert.equal(core.World.getPlayers().add(p), true);
  t.after(() => { core.TaskManager.cancelTasks(p); core.World.getPlayers().remove(p); });
  const sounds = [];
  t.mock.method(p.getPacketSender(), "sendSound", (id) => { sounds.push(id); });
  return { p, sounds };
}

function houseWith(t, furniture) {
  const owner = player(t);
  const save = Instance.createDefaultHouseSave();
  save.rooms[0][4][6] = { roomKey: "DUNGEON_CORRIDOR", rotation: 0, furniture };
  owner.p.setAttribute("construction:house", save);
  owner.p.moveTo(new core.Location(2954, 3224, 0));
  owner.p.setNeedsPlacement(false);
  t.after(() => House.releaseHouse(owner.p, true));
  assert.equal(House.enterHouse(owner.p, false), true);
  const house = House.houseFor(owner.p);
  t.after(() => core.TaskManager.cancelTasks(house));
  t.mock.method(House, "saveHouse", () => {});
  return { owner, house };
}

function click(who, object, option) {
  const at = object.getLocation();
  const clickType = object.getDefinition().getInteractions().indexOf(option) + 1;
  assert.ok(clickType > 0, `${object.getId()} offers ${option}`);
  PM.emitObjectInteraction({ player: who.p, object, objectId: object.getId(), clickType, location: { x: at.getX(), y: at.getY(), z: at.getZ() }, handled: false });
}

function ticks(n) {
  for (let i = 0; i < n; i++) core.TaskManager.process();
}

test("an oak dungeon door opens onto the recorded tiles and faces, then Close shuts it", (t) => {
  const { owner, house } = houseWith(t, { DUNGEON_DOOR_1: "OAK_DOOR" });
  const left = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak"));
  const right = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_rdoor_oak"));
  assert.ok(left && right, "both oak leaves are drawn");
  assert.equal(left.getLocation().getY(), right.getLocation().getY(), "the recorded doors face north or south");
  const face = left.getFace();
  const dy = face === 1 ? 1 : -1;
  click(owner, left, "Open");
  const openLeft = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak_open"));
  const openRight = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_rdoor_oak_open"));
  assert.ok(openLeft && openRight, "both leaves swing open");
  assert.equal(openLeft.getLocation().getY(), left.getLocation().getY() + dy);
  assert.equal(openRight.getLocation().getY(), right.getLocation().getY() + dy);
  const west = openLeft.getLocation().getX() < openRight.getLocation().getX() ? openLeft : openRight;
  const east = west === openLeft ? openRight : openLeft;
  assert.equal(west.getFace(), 0);
  assert.equal(east.getFace(), 2);
  assert.ok(owner.sounds.includes(81));
  assert.equal(house.furnitureObjects.some((object) => object.getId() === left.getId()), false);
  click(owner, openLeft, "Close");
  assert.equal(house.extraObjects.some((object) => object.getId() === openLeft.getId()), false);
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak")));
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_rdoor_oak")));
});

test("an oak cage door swings open, leaves an inviswall, and shuts itself two ticks later", (t) => {
  const owner = player(t);
  const save = Instance.createDefaultHouseSave();
  save.rooms[0][4][4] = { roomKey: "OUBLIETTE", rotation: 0, furniture: { PRISON: "OAK_CAGE" } };
  owner.p.setAttribute("construction:house", save);
  owner.p.moveTo(new core.Location(2954, 3224, 0));
  owner.p.setNeedsPlacement(false);
  t.after(() => House.releaseHouse(owner.p, true));
  assert.equal(House.enterHouse(owner.p, false), true);
  const house = House.houseFor(owner.p);
  t.after(() => core.TaskManager.cancelTasks(house));
  t.mock.method(House, "saveHouse", () => {});
  const door = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door"));
  assert.ok(door, "the oak cage door is drawn");
  const shut = { x: door.getLocation().getX(), y: door.getLocation().getY(), face: door.getFace() };
  click(owner, door, "Open");
  const open = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door_open"));
  const wall = house.extraObjects.find((object) => object.getId() === C.getLocId("inviswall"));
  assert.ok(open, "the cage door swings open");
  assert.ok(wall, "an inviswall stays on the shut tile");
  const wallOnDoor = house.extraObjects.find((object) => object.getId() === C.getLocId("inviswall")
    && object.getLocation().getX() === shut.x && object.getLocation().getY() === shut.y);
  assert.ok(wallOnDoor, "the inviswall stays on the shut tile");
  assert.equal(shut.face, 1, "the drawn oak cage door faces north");
  assert.equal(open.getLocation().getX(), shut.x);
  assert.equal(open.getLocation().getY(), shut.y + 1);
  assert.equal(open.getFace(), 2);
  assert.equal(house.furnitureObjects.some((object) => object.getId() === door.getId()), false);
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak")), "the cage walls stay up");
  ticks(2);
  assert.equal(house.extraObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door_open")), false);
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door")));
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak")));
});
