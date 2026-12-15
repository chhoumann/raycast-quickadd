import { Clipboard, type LaunchProps, Toast, showToast } from "@raycast/api";
import { type CaptureContext, capture } from "./lib/capture.ts";

export default async function CaptureClipboard(
  props: LaunchProps<{ launchContext?: CaptureContext }>,
) {
  const text = (await Clipboard.readText()) ?? "";
  if (!text.trim()) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Clipboard is empty",
    });
    return;
  }
  await capture(text, props.launchContext?.vaultPath);
}
