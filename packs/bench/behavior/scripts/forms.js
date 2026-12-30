import { system } from "@minecraft/server";
import { ActionFormData, FormCancelationReason } from "@minecraft/server-ui";

/** @import { Player } from "@minecraft/server" */

/**
 * Shows a menu and runs the chosen action.
 * @param {Player} player @param {string} title @param {string} body @param {[label: string, action: () => unknown][]} buttons
 * @param {() => boolean} [stillValid] checked after choosing, since the world may change while the menu is open
 */
export async function showForm(player, title, body, buttons, stillValid = () => true) {
  const form = new ActionFormData().title(title).body(body);
  for (const [label] of buttons) form.button(label);
  let response = await form.show(player);
  // The game refuses a menu while another screen, such as chat, is still closing.
  for (let i = 0; i < 10 && response.cancelationReason === FormCancelationReason.UserBusy; i++) {
    await system.waitTicks(5);
    response = await form.show(player);
  }
  if (response.selection === undefined || !stillValid()) return;
  await buttons[response.selection][1]();
}
