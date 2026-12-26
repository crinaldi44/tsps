// Run after `yarn build`: node --test tests/poh-servant-load.test.cjs
// House entry places the hired servant on a random open tile of a built room, including the
// basement and the upper floor. The load pick chooses a room and then a tile of that room.
// Wander radius is the house width. Real engine: every plugin, a real Player and a real house.
process.env.DISABLE_PLAYER_BOTS = "1";
const assert = require("node:assert/strict");
const path = require("node:path");
const { before, after, test } = require("node:test");
require("../dist/Server").Server.installProductionPathResolver();
const { CachePipeline } = require("../dist/game/cache/CachePipeline");
const { PluginManager: PM } = require("../dist/plugins/PluginManager");
const { Player } = require("../dist/game/entity/impl/player/Player");
const { PlayerSession } = require("../dist/net/PlayerSession");
const { NPCMovementCoordinator } = require("../dist/game/entity/impl/npc/NPCMovementCoordinator");

let core, House, Instance, Servants;
before(async () => {
  await CachePipeline.initialize(path.resolve(__dirname, ".."));
  core = PM.getCoreApi();
  core.ObjectDefinition.init();
  PM.loadFromDirectory(path.resolve(__dirname, "../plugins"));
  core.RegionManager.init();
  PM.emitServerStartup({});
  House = require("../plugins/skills/construction/House.Construction");
  Instance = require("../plugins/skills/construction/Instance.Construction");
  Servants = require("../plugins/skills/construction/Servants.Construction");
});
after(() => PM.emitServerShutdown({}));

let nextIndex = 8810;
function player(t) {
  const channel = { kind: "test", remoteAddress: "127.0.0.1", isOpen: () => true, send: () => true, close() {}, onData() {}, onError() {}, onClose() {} };
  const p = new Player(new PlayerSession(channel));
  p.getSession().setPlayer?.(p);
  p.setUsername("servantload" + nextIndex++);
  p.setAttribute("bot-skip-persistence", true);
  assert.equal(core.World.getPlayers().add(p), true);
  t.after(() => { core.TaskManager.cancelTasks(p); core.World.getPlayers().remove(p); });
  return p;
}

function servantSave() {
  const save = Instance.createDefaultHouseSave();
  save.owned = true;
  save.location = 1;
  save.rooms[0][2][2] = { roomKey: "DUNGEON_CORRIDOR", rotation: 0, furniture: {} };
  save.rooms[1][3][4] = { roomKey: "BEDROOM", rotation: 0, furniture: { BED: "WOODEN_BED" } };
  save.rooms[1][3][5] = { roomKey: "BEDROOM", rotation: 0, furniture: { BED: "WOODEN_BED" } };
  save.rooms[1][5][4] = { roomKey: "DINING_ROOM", rotation: 0, furniture: { BELL_PULL: "BELL_PULL" } };
  save.rooms[2][4][4] = { roomKey: "BEDROOM", rotation: 0, furniture: {} };
  save.servant = { id: Servants.SERVANTS[0].id, pay: 16 };
  return save;
}

function enter(t, owner) {
  owner.moveTo(new core.Location(2954, 3224, 0));
  owner.setNeedsPlacement(false);
  assert.equal(House.enterHouse(owner, false), true);
  const house = House.houseFor(owner);
  t.after(() => core.TaskManager.cancelTasks(house));
  return house;
}

function servantHouse(t) {
  const owner = player(t);
  owner.setAttribute("construction:house", servantSave());
  t.after(() => House.releaseHouse(owner, true));
  t.mock.method(House, "saveHouse", () => {});
  return { owner, house: enter(t, owner) };
}

function servantOf(house) {
  const npc = house.getNpcs().find(n => n.isRegistered() && n.getId() === Servants.SERVANTS[0].id);
  assert.ok(npc, "the hired servant is in the house");
  return npc;
}

function builtRooms(house) {
  const rooms = [];
  for (let plane = 0; plane < house.save.rooms.length; plane++) {
    for (let x = 0; x < house.save.rooms[plane].length; x++) {
      for (let y = 0; y < house.save.rooms[plane][x].length; y++) {
        if (house.save.rooms[plane][x][y]) rooms.push({ x, y, plane });
      }
    }
  }
  return rooms;
}

function openOffset(house, room) {
  const corner = house.roomCorner(room);
  for (let dx = 0; dx < 8; dx++) for (let dy = 0; dy < 8; dy++) {
    const tile = new core.Location(corner.getX() + dx, corner.getY() + dy, corner.getZ());
    if (!core.RegionManager.blocked(tile, house)) return { dx, dy };
  }
  assert.fail(`no open tile in room ${room.x},${room.y},${room.plane}`);
}

function inBuiltRoom(house, location) {
  const position = house.getRoomPositionAt(location);
  return Boolean(position && house.getRoom(position));
}

test("house entry places the servant on an open tile of a built room", (t) => {
  const { house } = servantHouse(t);
  const npc = servantOf(house);
  const at = npc.getLocation();
  assert.equal(inBuiltRoom(house, at), true);
  assert.equal(core.RegionManager.blocked(at, house), false);
  assert.equal(npc.getMovementCoordinator().getRadius(), house.gridSize * 8);
});

test("a forced room pick can place the servant in the basement or upstairs", (t) => {
  const { owner, house } = servantHouse(t);
  const rooms = builtRooms(house);
  const picks = [0, 2].map(plane => {
    const index = rooms.findIndex(room => room.plane === plane);
    assert.ok(index >= 0);
    return { plane, index, offset: openOffset(house, rooms[index]) };
  });
  House.releaseHouse(owner, true);
  const rolls = [];
  t.mock.method(Math, "random", () => rolls.shift() ?? 0);
  for (const pick of picks) {
    rolls.push(pick.index / rooms.length, (pick.offset.dx + 0.1) / 8, (pick.offset.dy + 0.1) / 8);
    const again = enter(t, owner);
    const npc = servantOf(again);
    assert.equal(npc.getLocation().getZ(), pick.plane);
    assert.equal(inBuiltRoom(again, npc.getLocation()), true);
    assert.equal(core.RegionManager.blocked(npc.getLocation(), again), false);
    House.releaseHouse(owner, true);
  }
});

test("repeated house entries do not keep the servant on one tile", (t) => {
  const { owner } = servantHouse(t);
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    House.releaseHouse(owner, true);
    const house = enter(t, owner);
    const at = servantOf(house).getLocation();
    seen.add(`${at.getX()},${at.getY()},${at.getZ()}`);
  }
  assert.ok(seen.size > 1, `expected more than one load tile, got ${[...seen]}`);
});

test("calling the servant places them on the player and wander continues from there", (t) => {
  const { owner, house } = servantHouse(t);
  Servants.callServant(owner);
  const npc = servantOf(house);
  const playerAt = owner.getLocation();
  assert.equal(npc.getLocation().getX(), playerAt.getX());
  assert.equal(npc.getLocation().getY(), playerAt.getY());
  assert.equal(npc.getLocation().getZ(), playerAt.getZ());
  assert.equal(npc.getSpawnPosition().getX(), playerAt.getX());
  assert.equal(npc.getSpawnPosition().getY(), playerAt.getY());
  assert.equal(npc.getSpawnPosition().getZ(), playerAt.getZ());
  assert.equal(npc.getMovementCoordinator().getRadius(), house.gridSize * 8);
});

function gardenSave() {
  const save = servantSave();
  // A garden on the edge of the built rooms, with unbuilt filler beside it.
  save.rooms[1][2][4] = { roomKey: "GARDEN", rotation: 0, furniture: { CENTERPIECE: "EXIT_PORTAL" } };
  return save;
}

function gardenHouse(t) {
  const owner = player(t);
  owner.setAttribute("construction:house", gardenSave());
  t.after(() => House.releaseHouse(owner, true));
  t.mock.method(House, "saveHouse", () => {});
  return { owner, house: enter(t, owner) };
}

test("a wandering servant stays in built rooms of a house with a garden", (t) => {
  const previous = NPCMovementCoordinator.WANDER_CHANCE;
  NPCMovementCoordinator.WANDER_CHANCE = 1;
  t.after(() => { NPCMovementCoordinator.WANDER_CHANCE = previous; });
  const { house } = gardenHouse(t);
  const npc = servantOf(house);
  const garden = builtRooms(house).find(room => house.getRoom(room)?.roomKey === "GARDEN");
  assert.ok(garden);
  const corner = house.roomCorner(garden);
  let stand = null;
  for (let dx = 2; dx < 6 && !stand; dx++) for (let dy = 2; dy < 6 && !stand; dy++) {
    const tile = new core.Location(corner.getX() + dx, corner.getY() + dy, corner.getZ());
    if (!core.RegionManager.blocked(tile, house)) stand = tile;
  }
  assert.ok(stand, "the garden has an open tile away from its edge");
  npc.moveTo(stand);
  const seen = new Set();
  let before = npc.getLocation().clone();
  for (let tick = 0; tick < 400; tick++) {
    core.World.process();
    const at = npc.getLocation().clone();
    seen.add(`${at.getX()},${at.getY()},${at.getZ()}`);
    assert.equal(inBuiltRoom(house, at), true, `tick ${tick} left a built room at ${at.getX()},${at.getY()},${at.getZ()}`);
    assert.equal(core.RegionManager.blocked(at, house), false);
    const stepped = Math.max(Math.abs(at.getX() - before.getX()), Math.abs(at.getY() - before.getY()));
    assert.equal(at.getZ(), before.getZ());
    assert.ok(stepped <= 1, `tick ${tick} jumped ${stepped} tiles`);
    before = at;
  }
  assert.ok(seen.size > 1, "the servant walked");
});

test("removing the room the servant stands in puts them back in a built room", (t) => {
  const { owner, house } = servantHouse(t);
  const npc = servantOf(house);
  const upstairs = builtRooms(house).find(room => room.plane === 2);
  assert.ok(upstairs);
  const corner = house.roomCorner(upstairs);
  const offset = openOffset(house, upstairs);
  npc.moveTo(new core.Location(corner.getX() + offset.dx, corner.getY() + offset.dy, 2));
  house.removeRoom(upstairs);
  assert.equal(house.rebuild(owner, true), true);
  core.World.process();
  const at = npc.getLocation();
  assert.equal(npc.isRegistered(), true);
  assert.equal(inBuiltRoom(house, at), true);
  assert.equal(core.RegionManager.blocked(at, house), false);
});
