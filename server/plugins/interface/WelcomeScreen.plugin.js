const WELCOME_SCREEN_GROUP_ID = 378;
const PLAY_BUTTON_UID = (WELCOME_SCREEN_GROUP_ID << 16) | 72;
const FIRST_OPTION_FLAG = 1 << 1;
// welcome_screen:motw (378:6) is empty in the cache; live sends its text every login (226/01637).
const MOTW_UID = (WELCOME_SCREEN_GROUP_ID << 16) | 6;
const ESC_KEY_COMPONENT = "welcome_screen:esckey";
/**
 * welcome_screen:banner (378:76), the large box at the top. welcome_screen_init puts a loading
 * spinner in it (script1188 with struct 781). Live then runs clientscript 1189, which asks Jagex's
 * content service and, when that has nothing, falls back to script1207 with graphic 1104 and op
 * "Play" (rsprox_transcripts/232/03212.txt, the same call in 223-242). script1207 hides the spinner,
 * shows the graphic in banner_artcanvas and gives the banner op1; clicking live's fallback enters the
 * game as Play does. The rsps.app banner and its link are tsps's own: tsps runs script1207 straight
 * away with sprite 30000 (data/sprites, see CustomSprites) and "Visit rsps.app", and answers a click
 * with url_open, which live never sends here.
 */
const BANNER_UID = (WELCOME_SCREEN_GROUP_ID << 16) | 76;
const BANNER_STRUCT = 781;
const BANNER_FALLBACK_SCRIPT = 1207;
const BANNER_SPRITE = 30000;
const BANNER_OPTION = "Visit rsps.app";
const BANNER_URL = "https://rsps.app";
/** world.json pluginConfig: the scroll's text; league worlds replace it with their own. */
const MOTW_CONFIG = "WelcomeScreen:messageOfTheWeek";
/**
 * welcome_screen:model1 (378:55) and welcome_screen:model2 (378:56) are empty models on the
 * scroll, one at each side of the message. Live fills each with clientscript 233, motw_setmodel:
 * component, model, offsetX, offsetY, angleX, angleY, angleZ, zoom, anim (rsprox 4277 and 4309,
 * rev 239). The two sides can use different models and cameras. Anim -1 is none.
 */
const MODEL_CONFIG = "WelcomeScreen:model";
const MOTW_MODEL_SCRIPT = 233;
const MODEL1_UID = (WELCOME_SCREEN_GROUP_ID << 16) | 55;
const MODEL2_UID = (WELCOME_SCREEN_GROUP_ID << 16) | 56;
const MODEL_ZOOM = 1500;
const MODEL_ANIM_NONE = -1;
/** Preset models already on the welcome screen. The world config page lists these by name. */
const MODEL_OPTIONS = [
  { value: 9628, label: "Bacteria (9628)" },
  { value: 9629, label: "Virus (9629)" },
  { value: 10221, label: "Christmas scene (10221)" },
  { value: 10222, label: "Christmas scene (10222)" },
  { value: 10223, label: "Santa (10223)" },
  { value: 10224, label: "Preset pair (10224)" },
  { value: 10225, label: "Scamming scene (10225)" },
  { value: 10226, label: "Scamming scene (10226)" },
  { value: 10227, label: "Scamming scene (10227)" },
  { value: 10228, label: "Scamming scene (10228)" },
  { value: 10229, label: "Security scene (10229)" },
  { value: 10230, label: "Security scene (10230)" },
  { value: 10232, label: "Security lock (10232)" },
  { value: 10233, label: "Preset scene (10233)" },
  { value: 10234, label: "Preset scene (10234)" },
  { value: 11210, label: "Later preset scene (11210)" },
  { value: 11211, label: "Later preset scene (11211)" },
  { value: 11212, label: "Later preset scene (11212)" },
  { value: 46948, label: "Scroll (46948)" },
];
const pending = new WeakMap();
const visible = new WeakSet();
let api;

function inWilderness(player) {
  return api.core.Wilderness.isInLocation(player?.getLocation?.());
}

/**
 * The chatbox greeting, sent as the welcome chat type as live does (rsprox `type=108`). A game mode
 * with worlds of its own rewrites it through `welcome-screen:greeting` { player, worldName, text }
 * (a Hardcore world: "Welcome to Hardcore Old School RuneScape.").
 */
function greet(player) {
  const worldName = api.core.WorldDefinition.getWorldDefinition().name;
  const greeting = { player, worldName, text: `Welcome to ${worldName}.` };
  api.emitCustomEvent("welcome-screen:greeting", greeting);
  player.getPacketSender().sendTypedMessage(api.core.ChatType.WELCOME, String(greeting.text));
  // Live's next line is the "Did you know?" tip (LoginTips).
  api.emitCustomEvent("welcome-screen:greeted", { player });
}

function login({ player, isNewAccount, reconnect }) {
  // Live sends neither the greeting nor the tip after a [reconnect] (rsprox 230/02957, 230/02875).
  if (reconnect !== true) greet(player);
  // Mobile, new accounts and Wilderness logins enter the world directly.
  if (isNewAccount || inWilderness(player)
      || player.getAttribute(api.core.MOBILE_CLIENT_ATTRIBUTE) === true) return;
  // So does a login a plugin answers without it (`welcome-screen:skip` { player, skip }), such as a Fight Cave run
  // resumed: live greets it with the cave's own line.
  const request = { player, skip: false };
  api.emitCustomEvent("welcome-screen:skip", request);
  if (request.skip) return;
  pending.set(player, reconnect === true);
  resumeWelcomeScreen({ player });
}

function resumeWelcomeScreen({ player }) {
  if (!pending.has(player)) return;
  // The synchronous login bootstrap initializes camera, chat and account varcs first.
  queueMicrotask(() => showWelcomeScreen(player));
}

function resume(player) {
  if (inWilderness(player)) return;
  visible.add(player);
  api.core.dispatchClientMessages(player, [{
    type: "widget_action", widgetId: PLAY_BUTTON_UID, groupId: WELCOME_SCREEN_GROUP_ID, childId: PLAY_BUTTON_UID & 0xffff,
    buttonNum: 1, slot: -1, itemId: -1,
  }]);
}

function modelId(value) {
  return Number.isInteger(value) && value >= 1 && value <= 0x7fffffff ? value : null;
}

function whole(value, fallback) {
  return Number.isInteger(value) ? value : fallback;
}

/** One side of the scroll, as live runs motw_setmodel. A side with no model stays empty. */
function showMotwModel(sender, uid, model, offsetX, offsetY, angleX, angleY, angleZ, zoom, anim) {
  const id = modelId(model);
  if (id === null) return;
  sender.sendClientScript(
    MOTW_MODEL_SCRIPT, uid, id,
    whole(offsetX, 0), whole(offsetY, 0),
    whole(angleX, 0), whole(angleY, 0), whole(angleZ, 0),
    whole(zoom, MODEL_ZOOM), whole(anim, MODEL_ANIM_NONE),
  );
}

function showMotwModels(sender) {
  const shared = api.getPluginConfig(MODEL_CONFIG, "");
  const left = api.getPluginConfig("WelcomeScreen:modelLeft", "");
  const right = api.getPluginConfig("WelcomeScreen:modelRight", "");
  showMotwModel(
    sender, MODEL1_UID, modelId(left) ?? shared,
    api.getPluginConfig("WelcomeScreen:leftOffsetX", 0),
    api.getPluginConfig("WelcomeScreen:leftOffsetY", 0),
    api.getPluginConfig("WelcomeScreen:leftAngleX", 0),
    api.getPluginConfig("WelcomeScreen:leftAngleY", 0),
    api.getPluginConfig("WelcomeScreen:leftAngleZ", 0),
    api.getPluginConfig("WelcomeScreen:leftZoom", MODEL_ZOOM),
    api.getPluginConfig("WelcomeScreen:leftAnim", MODEL_ANIM_NONE),
  );
  showMotwModel(
    sender, MODEL2_UID, modelId(right) ?? shared,
    api.getPluginConfig("WelcomeScreen:rightOffsetX", 0),
    api.getPluginConfig("WelcomeScreen:rightOffsetY", 0),
    api.getPluginConfig("WelcomeScreen:rightAngleX", 0),
    api.getPluginConfig("WelcomeScreen:rightAngleY", 0),
    api.getPluginConfig("WelcomeScreen:rightAngleZ", 0),
    api.getPluginConfig("WelcomeScreen:rightZoom", MODEL_ZOOM),
    api.getPluginConfig("WelcomeScreen:rightAnim", MODEL_ANIM_NONE),
  );
}

function showWelcomeScreen(player) {
  const reconnect = pending.get(player);
  if (reconnect === undefined) return;
  if (inWilderness(player)) {
    pending.delete(player);
    return;
  }
  const creation = { player, pending: false };
  api.emitCustomEvent("account:creation-pending", creation);
  if (creation.pending || !pending.delete(player)) return;
  // A resumed connection goes through Play once setup is clear, restoring its interfaces.
  if (reconnect) {
    resume(player);
    return;
  }
  visible.add(player);
  const sender = player.getPacketSender();
  sender.sendRootInterface(WELCOME_SCREEN_GROUP_ID);
  sender.sendInterfaceFlags(PLAY_BUTTON_UID, FIRST_OPTION_FLAG);
  sender.sendString(String(api.getPluginConfig(MOTW_CONFIG, `Welcome to ${api.core.WorldDefinition.getWorldDefinition().name}!`)), MOTW_UID);
  showMotwModels(sender);
  // script1207(struct, graphic, op1, coord, coord): struct 781 has no close button, so the coords go unused.
  sender.sendInterfaceFlags(BANNER_UID, FIRST_OPTION_FLAG);
  sender.sendClientScript(BANNER_FALLBACK_SCRIPT, BANNER_STRUCT, BANNER_SPRITE, BANNER_OPTION, 0, 0);
  api.emitCustomEvent("welcome-screen:shown", { player });
}

function openBanner({ player }) {
  if (!visible.has(player)) return false;
  player.getPacketSender().sendUrlOpen(BANNER_URL);
}

function play({ player }) {
  if (!visible.delete(player)) return false;
  const root = api.core.resolveGameframeRoot(player);
  for (const packet of api.core.encodeGameframeBootstrap(player.getUsername(), root,
      player.getAttribute(api.core.XPDROPS_ENABLED_ATTRIBUTE) === true, api.core.GameConstants.WORLD_TYPE.label,
      !api.core.dataOrbsHidden(player), api.core.World.getProcessCycle())) {
    player.getSession().sendClientPacket(packet);
  }
  // The saved spellbook selector and quest varps were sent at login and survive a root swap.
  // The bootstrap replaces chat group 162, including a dialogue opened while welcome was up.
  // Redraw before other ready listeners can install a newer pane; never restart scene actions.
  player.getDialogueManager().refreshCurrent();
  api.emitCustomEvent("gameframe:ready", { player });
  return false;
}

/**
 * "player:widget-action": Esc on the welcome screen (welcome_screen_init binds it to esckey's op1,
 * "Close") enters the game as Play does: live answers it exactly as it answers Play
 * (rsprox_transcripts/233/00747.txt, 235/03353.txt). It goes on as a Play click, so every
 * plugin waiting for Play (music, emotes, settings, Barrows, quests) sees it too.
 */
function escape(event) {
  const { player, packet } = event;
  if (event.handled || !visible.has(player) || packet.buttonNum !== 1) return;
  if (packet.widgetId !== api.core.CacheDefinitions.getComponentId(ESC_KEY_COMPONENT)) return;
  packet.widgetId = PLAY_BUTTON_UID;
  packet.childId = PLAY_BUTTON_UID & 0xffff;
}

function clear({ player }) {
  pending.delete(player);
  visible.delete(player);
}

module.exports = {
  name: "WelcomeScreen",
  description: "Welcome screen at login with the message of the week, optional models beside it, an rsps.app banner and a Play button, set by the world's plugin config.",
  config: {
    "WelcomeScreen:messageOfTheWeek": {
      type: "string", label: "Message of the week", defaultText: "Welcome to <world name>!",
      help: "Text on the scroll at the bottom of the welcome screen. Takes <col=rrggbb> and <br> tags. League worlds show their own message instead.",
    },
    "WelcomeScreen:model": {
      type: "enum", label: "Message of the week model", defaultText: "None", values: MODEL_OPTIONS,
      help: "Model drawn on both sides of the scroll, unless a side names its own. Leave it on the default to keep those slots empty.",
    },
    "WelcomeScreen:modelLeft": {
      type: "number", label: "Left message of the week model", defaultText: "The shared model",
      integer: true, min: 1, max: 2147483647,
      help: "Model on the left of the scroll. Any cache model id. Empty uses the shared model.",
    },
    "WelcomeScreen:modelRight": {
      type: "number", label: "Right message of the week model", defaultText: "The shared model",
      integer: true, min: 1, max: 2147483647,
      help: "Model on the right of the scroll. Any cache model id. Empty uses the shared model.",
    },
    "WelcomeScreen:leftOffsetX": {
      type: "number", label: "Left model offset X", default: 0, integer: true,
      help: "Horizontal offset of the left scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:leftOffsetY": {
      type: "number", label: "Left model offset Y", default: 0, integer: true,
      help: "Vertical offset of the left scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:leftAngleX": {
      type: "number", label: "Left model angle X", default: 0, integer: true,
      help: "X angle of the left scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:leftAngleY": {
      type: "number", label: "Left model angle Y", default: 0, integer: true,
      help: "Y angle of the left scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:leftAngleZ": {
      type: "number", label: "Left model angle Z", default: 0, integer: true,
      help: "Z angle of the left scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:leftZoom": {
      type: "number", label: "Left model zoom", default: 1500, integer: true, min: 1,
      help: "Zoom of the left scroll model. The empty cache slot uses 1500.",
    },
    "WelcomeScreen:leftAnim": {
      type: "number", label: "Left model animation", default: -1, integer: true, min: -1,
      help: "Sequence played by the left scroll model. -1 is none.",
    },
    "WelcomeScreen:rightOffsetX": {
      type: "number", label: "Right model offset X", default: 0, integer: true,
      help: "Horizontal offset of the right scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:rightOffsetY": {
      type: "number", label: "Right model offset Y", default: 0, integer: true,
      help: "Vertical offset of the right scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:rightAngleX": {
      type: "number", label: "Right model angle X", default: 0, integer: true,
      help: "X angle of the right scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:rightAngleY": {
      type: "number", label: "Right model angle Y", default: 0, integer: true,
      help: "Y angle of the right scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:rightAngleZ": {
      type: "number", label: "Right model angle Z", default: 0, integer: true,
      help: "Z angle of the right scroll model, as motw_setmodel sets it.",
    },
    "WelcomeScreen:rightZoom": {
      type: "number", label: "Right model zoom", default: 1500, integer: true, min: 1,
      help: "Zoom of the right scroll model. The empty cache slot uses 1500.",
    },
    "WelcomeScreen:rightAnim": {
      type: "number", label: "Right model animation", default: -1, integer: true, min: -1,
      help: "Sequence played by the right scroll model. -1 is none.",
    },
  },
  dependsOn: ["Wilderness"],
  register(pluginApi) {
    api = pluginApi;
    api.onPlayerLogin(login);
    api.onInterfaceActionButton(PLAY_BUTTON_UID, play);
    api.onInterfaceActionButton(BANNER_UID, openBanner);
    api.onCustomEvent("player:widget-action", escape);
    api.onCustomEvent("account:creation-complete", resumeWelcomeScreen);
    api.onPlayerDisconnect(clear);
    api.onPlayerLogout(clear);
    api.log("registered");
  },
};
