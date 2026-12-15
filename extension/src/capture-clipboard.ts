import { Clipboard, type LaunchProps, Toast, showToast } from "@raycast/api";
import { type CaptureContext, capture } from "./lib/capture.ts";

export default async function CaptureClipboard(
  props: LaunchProps<{ launchContext?: CaptureContext }>,
) {
  let text: string;
  try {
    text = (await Clipboard.readText()) ?? "";
  } catch {
    await showToast({
      style: Toast.Style.Failure,
      title: "Could not read the clipboard",
    });
    return;
  }
  if (!text.trim()) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Clipboard is empty",
    });
    return;
  }
  await capture(text, props.launchContext?.vaultPath);
}
