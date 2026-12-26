// Run after a build: node --test tests/construction-dungeon-doors.test.cjs
// POH dungeon doors swing to the recorded open tiles and faces, play synth 81, and Close
// puts the shut leaves back (rsprox.net 2885 ticks 706-708 and 768, 1651-1654). Oak pick
// succeeds one tick after the attempt line (2885 ticks 1742-1744, 2881 ticks 4536-4538).
// A cage door leaves an inviswall on the shut tile and closes itself two ticks later
// (2877 ticks 8977-8979, 2885 ticks 5030-5032). A click walks the opener onto the shut tile,
// and on the open tick onto the open leaf (2877 ticks 8971-8977 and 11895, 2885 ticks 5021-5030).
// Real engine: every plugin, a real Player, a real house instance.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");

let core, C, House, Instance, Dungeon;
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
  Dungeon = require("../plugins/skills/construction/Dungeon.Construction");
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
  const messages = [];
  t.mock.method(p.getPacketSender(), "sendSound", (id, volume, delay) => { sounds.push({ id, delay: delay ?? 0 }); });
  t.mock.method(p, "sendMessage", (text) => { messages.push(text); });
  t.mock.method(p.getPacketSender(), "sendTypedMessage", (_type, text) => { messages.push(text); });
  return { p, sounds, messages };
}

function houseWith(t, furniture, buildingMode = false) {
  const owner = player(t);
  const save = Instance.createDefaultHouseSave();
  save.rooms[0][4][6] = { roomKey: "DUNGEON_CORRIDOR", rotation: 0, furniture };
  owner.p.setAttribute("construction:house", save);
  owner.p.moveTo(new core.Location(2954, 3224, 0));
  owner.p.setNeedsPlacement(false);
  t.after(() => House.releaseHouse(owner.p, true));
  assert.equal(House.enterHouse(owner.p, buildingMode), true);
  const house = House.houseFor(owner.p);
  t.after(() => core.TaskManager.cancelTasks(house));
  t.mock.method(House, "saveHouse", () => {});
  return { owner, house };
}

function soundIds(who) {
  return who.sounds.map((sound) => sound.id);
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

// The open queues the walk during the click; the step is taken on that turn's movement,
// before the next task tick clears the clipping flag the step borrows.
function step(who) {
  who.p.getMovementQueue().process();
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
  assert.ok(soundIds(owner).includes(81));
  assert.equal(house.furnitureObjects.some((object) => object.getId() === left.getId()), false);
  click(owner, openLeft, "Close");
  assert.equal(house.extraObjects.some((object) => object.getId() === openLeft.getId()), false);
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak")));
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_rdoor_oak")));
});

function cageHouse(t, cage = "OAK_CAGE", rotation = 0) {
  const owner = player(t);
  const save = Instance.createDefaultHouseSave();
  save.rooms[0][4][4] = { roomKey: "OUBLIETTE", rotation, furniture: { PRISON: cage } };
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

function standInsideCage(who, door) {
  const face = door.getFace();
  const dx = face === 1 ? 0 : face === 3 ? 0 : face === 2 ? 0 : 0;
  const dy = face === 1 ? -1 : face === 3 ? 1 : face === 2 ? 1 : -1;
  who.p.moveTo(new core.Location(door.getLocation().getX() + dx, door.getLocation().getY() + dy, door.getLocation().getZ()));
}

test("an oak cage door swings open, leaves an inviswall, and shuts itself two ticks later", (t) => {
  const { owner, house } = cageHouse(t);
  const door = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door"));
  assert.ok(door, "the oak cage door is drawn");
  const shut = { x: door.getLocation().getX(), y: door.getLocation().getY(), face: door.getFace() };
  owner.p.moveTo(door.getLocation());
  owner.p.setNeedsPlacement(false);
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
  assert.ok(soundIds(owner).includes(67));
  assert.equal(house.furnitureObjects.some((object) => object.getId() === door.getId()), false);
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak")), "the cage walls stay up");
  step(owner);
  assert.equal(owner.p.getLocation().getX(), shut.x);
  assert.equal(owner.p.getLocation().getY(), shut.y + 1);
  assert.equal(owner.p.getMovementQueue().canWalk(0, -1), false, "the inviswall still blocks the doorway");
  ticks(1);
  assert.equal(owner.p.hasFlag("movement:ignore-clipping"), false, "the borrowed step ends once the opener is across");
  ticks(1);
  assert.equal(house.extraObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door_open")), false);
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak_door")));
  assert.ok(house.furnitureObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_oak")));
});

test("a steel-plated door uses the oak swing with its own open leaves", (t) => {
  const { owner, house } = houseWith(t, { DUNGEON_DOOR_1: "STEEL_PLATED_DOOR" });
  const left = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_steel"));
  assert.ok(left, "the steel left leaf is drawn");
  const face = left.getFace();
  const dy = face === 1 ? 1 : -1;
  click(owner, left, "Open");
  const openLeft = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_steel_open"));
  const openRight = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_rdoor_steel_open"));
  assert.ok(openLeft && openRight, "both steel leaves swing open");
  assert.equal(openLeft.getLocation().getY(), left.getLocation().getY() + dy);
  assert.ok(soundIds(owner).includes(81));
});

test("Pick-lock on an unlocked oak door says it is not locked and opens it", (t) => {
  const { owner, house } = houseWith(t, { DUNGEON_DOOR_1: "OAK_DOOR" });
  const left = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak"));
  click(owner, left, "Pick-lock");
  assert.ok(owner.messages.includes("The door is not locked."));
  assert.ok(house.extraObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak_open")));
});

test("a guest pick on a locked oak door opens one tick after the attempt", (t) => {
  const { house } = houseWith(t, { DUNGEON_DOOR_1: "OAK_DOOR" });
  Dungeon.setChallengeMode(house, true);
  const guest = player(t);
  house.enter(guest.p);
  guest.p.getSkillManager().setCurrentLevel?.(core.Skill.THIEVING, 99);
  t.mock.method(Math, "random", () => 0);
  const left = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak"));
  guest.p.moveTo(left.getLocation());
  click(guest, left, "Pick-lock");
  assert.ok(guest.messages.includes("You attempt to pick the lock..."));
  assert.equal(house.extraObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak_open")), false);
  ticks(1);
  assert.ok(guest.messages.includes("You pick the lock and the door opens."));
  assert.ok(guest.sounds.some((sound) => sound.id === 2407 && sound.delay === 5));
  assert.ok(soundIds(guest).includes(2419));
  assert.ok(soundIds(guest).includes(81));
  assert.ok(house.extraObjects.some((object) => object.getId() === C.getLocId("poh_dungeon_ldoor_oak_open")));
});

test("a cage-door click walks the opener out onto the open leaf", (t) => {
  const { owner, house } = cageHouse(t, "BONE_CAGE", 1);
  const door = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door"));
  assert.ok(door, "the bone cage door is drawn");
  assert.equal(door.getFace(), 2, "one turn draws the cage door on the east");
  const shut = door.getLocation();
  owner.p.moveTo(new core.Location(shut.getX() - 1, shut.getY(), shut.getZ()));
  owner.p.setNeedsPlacement(false);
  owner.p.getMovementQueue().walkToObject(door, {
    execute() { click(owner, door, "Open"); },
  }, 1);
  let openedAt = null;
  for (let i = 0; i < 6; i++) {
    core.World.process();
    owner.p.setNeedsPlacement(false);
    const open = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door_open"));
    if (open && !openedAt) openedAt = { x: owner.p.getLocation().getX(), y: owner.p.getLocation().getY() };
    if (open) break;
  }
  const open = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door_open"));
  assert.ok(open, "the click opens the cage door");
  assert.deepEqual(openedAt, { x: shut.getX() + 1, y: shut.getY() }, "the opener walks onto the open leaf on the open tick");
  assert.equal(owner.p.getLocation().getX(), shut.getX() + 1);
  assert.equal(owner.p.getLocation().getY(), shut.getY());
  ticks(1);
  assert.equal(owner.p.hasFlag("movement:ignore-clipping"), false, "the doorway blocks again after the step");
});

test("a turned oubliette opens its cage door onto the tile the door faces", (t) => {
  const { owner, house } = cageHouse(t, "BONE_CAGE", 1);
  const door = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door"));
  assert.ok(door, "the bone cage door is drawn");
  assert.equal(door.getFace(), 2, "one turn draws the cage door on the east");
  const shut = door.getLocation();
  owner.p.moveTo(shut);
  owner.p.setNeedsPlacement(false);
  click(owner, door, "Open");
  const open = house.extraObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door_open"));
  assert.ok(open, "the cage door swings open");
  assert.equal(open.getLocation().getX(), shut.getX() + 1);
  assert.equal(open.getLocation().getY(), shut.getY());
  assert.equal(open.getFace(), 3);
  step(owner);
  assert.equal(owner.p.getLocation().getX(), shut.getX() + 1);
  assert.equal(owner.p.getLocation().getY(), shut.getY());
});

test("a cage door refuses the outside tile, and the owner forces it during challenge", (t) => {
  const { owner, house } = cageHouse(t, "BONE_CAGE");
  const door = house.furnitureObjects.find((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door"));
  assert.ok(door, "the bone cage door is drawn");
  const face = door.getFace();
  const dy = face === 1 ? 1 : -1;
  owner.p.moveTo(new core.Location(door.getLocation().getX(), door.getLocation().getY() + dy, door.getLocation().getZ()));
  click(owner, door, "Pick-lock");
  assert.ok(owner.messages.includes("Why do you want to go in there?"));
  Dungeon.setChallengeMode(house, true);
  standInsideCage(owner, door);
  click(owner, door, "Open");
  assert.ok(owner.messages.includes("The door is locked."));
  owner.p.moveTo(door.getLocation());
  owner.p.setNeedsPlacement(false);
  click(owner, door, "Force");
  assert.ok(owner.messages.includes("It's your door so you don't need to force the lock."));
  assert.ok(house.extraObjects.some((object) => object.getId() === C.getLocId("poh_cage_dungeon_bones_door_open")));
  assert.ok(soundIds(owner).includes(48));
  step(owner);
  assert.equal(owner.p.getLocation().getY(), door.getLocation().getY() + (door.getFace() === 1 ? 1 : -1));
});
