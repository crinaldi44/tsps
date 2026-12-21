"use strict";

/**
 * Theatre Tutor: a custom Ver Sinhaza NPC (50000, cloned from Sugadinti Vitur) who talks
 * about the Theatre of Blood and opens the wiki layout interface.
 */
const Shared = require("./Shared.TheatreOfBlood");

const NPC_NAME = "Theatre Tutor";
const NPC_ID = 50000;

function speakerId(event) {
  return event.npcId ?? event.npc?.getId?.() ?? event.target?.getId?.() ?? NPC_ID;
}

function say(player, id, lines, after) {
  const { DialogueChainBuilder, NpcDialogue, ActionDialogue, EndDialogue } = Shared.core();
  const chain = new DialogueChainBuilder();
  lines.forEach((text, index) => chain.add(new NpcDialogue(index, id, text)));
  if (after) chain.add(new ActionDialogue(lines.length, { execute: after }));
  else chain.add(new EndDialogue(lines.length));
  player.getDialogueManager().startDialogues(chain);
}

function openLayouts(player) {
  Shared.api().emitCustomEvent("tob:open-layouts", { player });
}

function rooms(player, id) {
  say(player, id, [
    "Maiden of Sugadinti first: keep moving, and do not let her blood pool under you.",
    "Pestilent Bloat walks the hall. Hide behind the pillars when he vents.",
    "Nylocas swarm by colour. Sotetseg walks the chosen into the maze.",
    "Xarpus turns and spits. Verzik waits on her throne, and she does not forgive a sloppy freeze.",
  ]);
}

function kit(player, id) {
  say(player, id, [
    "Bring a role: melee, mage, or range. Entry Mode forgives a mixed kit; a serious party does not.",
    "Fill a rune pouch, pack brews and restores, and wear the best you can keep on through the rooms.",
    "If you want a ready kit, I can lay one out for you.",
  ], () => Shared.options(player, "Shall I prepare a layout?",
    "Yes, show me the layouts.", () => openLayouts(player),
    "Not yet.", () => say(player, id, ["Then return when your bags are ready."])));
}

function prepare(player, id) {
  say(player, id, [
    "Choose a kit. I will bank what you carry and lay out the rest.",
  ], () => openLayouts(player));
}

function talkTo(event) {
  const { player } = event;
  const id = speakerId(event);
  say(player, id, [
    "Aspirant. The Theatre of Blood drinks the careless. Speak, and I will see you armed for it.",
  ], () => Shared.options(player, "What do you need?",
    "What waits inside?", () => rooms(player, id),
    "What should I bring?", () => kit(player, id),
    "Prepare a layout.", () => prepare(player, id),
    "I'll be on my way.", () => say(player, id, ["Then go. The Theatre remembers the bold, and the foolish."])));
  return true;
}

function quickLayout({ player }) {
  openLayouts(player);
  return true;
}

module.exports = function registerTheatreTutor(api) {
  Shared.bind(api);
  api.onNpcInteraction(NPC_NAME, { "Talk-to": talkTo, "Quick-layout": quickLayout });
};

module.exports._test = { NPC_NAME, NPC_ID, talkTo, quickLayout };
