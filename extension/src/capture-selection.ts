import {
  type LaunchProps,
  Toast,
  getSelectedText,
  showToast,
} from "@raycast/api";
import { type CaptureContext, capture } from "./lib/capture.ts";

export default async function CaptureSelection(
  props: LaunchProps<{ launchContext?: CaptureContext }>,
) {
  const text = await getSelectedText().catch(() => "");
  if (!text.trim()) {
    await showToast({ style: Toast.Style.Failure, title: "No text selected" });
    return;
  }
  await capture(text, props.launchContext?.vaultPath);
}
