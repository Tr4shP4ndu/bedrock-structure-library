import { system } from "@minecraft/server";
import { ActionFormData, FormCancelationReason } from "@minecraft/server-ui";

/** @import { Player } from "@minecraft/server" */
/** @typedef {[label: string, action: () => unknown, icon?: string]} Button `icon` is a picture in the resource pack */

/**
 * Shows a menu and runs the chosen action.
 * @param {Player} player @param {string} title @param {string} body @param {Button[]} buttons
 * @param {() => boolean} [stillValid] checked after choosing, since the world may change while the menu is open
 */
export async function showForm(player, title, body, buttons, stillValid = () => true) {
  // Plain titles are kept long: with one as short as "Yes", the game skipped the checks that pick a look.
  const form = new ActionFormData().title(title.startsWith(LOOK) ? title : `Structure Bench: ${title}`).body(body);
  for (const [label, , icon] of buttons) form.button(label, icon);
  let response = await form.show(player);
  // The game refuses a menu while another screen, such as chat, is still closing.
  for (let i = 0; i < 10 && response.cancelationReason === FormCancelationReason.UserBusy; i++) {
    await system.waitTicks(5);
    response = await form.show(player);
  }
  if (response.selection === undefined || !stillValid()) return;
  await buttons[response.selection][1]();
}

// ---- Screens with their own look, drawn by ui/slib_forms.json in the resource pack ----

// Codes that players can't see. They tell the resource pack which look to use.
const LOOK = "§s§l§i§b";
const LOOKS = { book: `${LOOK}§o§r`, box: `${LOOK}§x§r` };
const SLOT = "§p§g"; // marks a button with a fixed place on the page
const PLAIN = "slib:plain";

/** Whether the player chose the game's normal menus. @param {Player} player */
export const usesPlain = (player) => player.getDynamicProperty(PLAIN) === true;
/** @param {Player} player @param {boolean} value */
export const setPlain = (player, value) => player.setDynamicProperty(PLAIN, value || undefined);

/** Keeps a name on one line. @param {string} text */
export const short = (text) => (text.length > 21 ? `${text.slice(0, 19).trimEnd()}...` : text);

/** Shows buttons at the places `slots` says, with nothing in between. @param {(Button | undefined)[]} slots @param {(i: number) => boolean} isFixed */
const fill = (slots, isFixed) =>
  Array.from(slots, (b, i) => /** @type {Button} */ ([(b?.[0] ?? "") + (isFixed(i) ? SLOT : ""), b?.[1] ?? (() => {}), b?.[2]]));

/**
 * An open book: `rows` on the left page, and one entry with its picture on the right.
 * @param {Player} player
 * @param {{ title: string, about: string, picture?: string, open: () => unknown, first?: Button, second?: Button, rows: Button[] }} page
 * @param {() => boolean} stillValid
 */
export function showBook(player, { title, about, picture, open, first, second, rows }, stillValid) {
  if (usesPlain(player)) {
    return showForm(player, title, about, [first, second, ...rows].filter((b) => b !== undefined), stillValid);
  }
  const buttons = fill([["", open, picture], first, second, ...rows], (i) => i < 3);
  return showForm(player, LOOKS.book + title, about, buttons, stillValid);
}

export const SLOTS_PER_BOX = 12;

/**
 * A chest with a slot for each kind of item, and up to three buttons below.
 * @param {Player} player @param {{ title: string, about: string, slots: Button[], actions: Button[] }} box @param {() => boolean} stillValid
 */
export function showBox(player, { title, about, slots, actions }, stillValid) {
  if (usesPlain(player)) return showForm(player, title, about, [...actions, ...slots], stillValid);
  const places = [...slots, ...Array(SLOTS_PER_BOX - slots.length).fill(undefined), actions[0], actions[1], actions[2]];
  return showForm(player, LOOKS.box + title, about, fill(places, (i) => i >= SLOTS_PER_BOX), stillValid);
}
