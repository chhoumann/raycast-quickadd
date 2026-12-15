import { getPreferenceValues } from "@raycast/api";
import { createObsidianCli } from "./obsidianCli.ts";
import { createSuggestions } from "./suggest.ts";

const cli = createObsidianCli(() => getPreferenceValues<Preferences>().cliPath);
export const { prepareVault, runChoice, startInteractive } = cli;
export const { suggestLinks, suggestTags } = createSuggestions(cli);
