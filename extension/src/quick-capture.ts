import type { LaunchProps } from "@raycast/api";
import { type CaptureContext, capture } from "./lib/capture.ts";

export default function QuickCapture(
  props: LaunchProps<{
    arguments: Arguments.QuickCapture;
    launchContext?: CaptureContext;
  }>,
) {
  return capture(props.arguments.text, props.launchContext?.vaultPath);
}
