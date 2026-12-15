import { Toast, getPreferenceValues, showToast } from "@raycast/api";
import { doneMessage } from "./interactive.ts";
import { prepareVault, runChoice } from "./obsidian.ts";
import { resolveCaptureChoice } from "./capture-choice.ts";
import { headlessCurrentNote } from "./current-note.ts";
import {
  NO_QUICKADD_VAULT,
  OBSIDIAN_MISSING,
  chooseVault,
  readRegistry,
} from "./vaults.ts";

export interface CaptureContext {
  vaultPath?: string;
}

export async function capture(
  text: string,
  contextVaultPath: string | undefined,
): Promise<void> {
  const { captureChoice, vaultPath } =
    getPreferenceValues<Preferences.QuickCapture>();

  const toast = await showToast({
    style: Toast.Style.Animated,
    title: "Capturing...",
  });
  try {
    const registry = readRegistry();
    if (!registry) throw new Error(OBSIDIAN_MISSING);
    if ("error" in registry) throw new Error(registry.error);
    const chosen = chooseVault(contextVaultPath ?? vaultPath, registry);
    if (chosen.kind === "none") throw new Error(NO_QUICKADD_VAULT);
    if (chosen.kind === "pick") {
      throw new Error(
        "Several vaults have QuickAdd. Choose one in the extension's Vault preference.",
      );
    }
    const ready = await prepareVault(chosen.vault, registry);
    if (!ready.ok) throw new Error(ready.message);
    const choice = resolveCaptureChoice(ready.choices, captureChoice);
    const result = await runChoice(chosen.vault, choice.id, {
      vars: { value: text },
      current: headlessCurrentNote(choice),
    });
    if (!result.ok) {
      throw new Error(result.error ?? "Capture failed");
    }
    toast.style = Toast.Style.Success;
    toast.title = doneMessage(choice.name, result);
  } catch (error) {
    await toast.hide();
    await showToast({
      style: Toast.Style.Failure,
      title: "Could not capture",
      message: error instanceof Error ? error.message : undefined,
    });
  }
}
