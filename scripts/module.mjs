/**
 * Path Doctor — finds broken file paths in a Foundry VTT world after files were moved or renamed
 * (for example while tidying The Forge's Asset Library) and fixes them, with an undo.
 */
import { MODULE, scanWorld, applyFixes, undoLast } from "./world.mjs";
import { PathDoctor } from "./app.mjs";

Hooks.once("init", () => {
  game.settings.register(MODULE, "history", { scope: "world", config: false, type: Array, default: [] });
  game.settings.registerMenu(MODULE, "open", {
    name: "PATHDOCTOR.MenuName",
    label: "PATHDOCTOR.MenuLabel",
    hint: "PATHDOCTOR.MenuHint",
    icon: "fa-solid fa-stethoscope",
    type: PathDoctor,
    restricted: true
  });
});

Hooks.once("ready", () => {
  const mod = game.modules.get(MODULE);
  if (mod) mod.api = { open: () => PathDoctor.open(), scanWorld, applyFixes, undoLast };
});
