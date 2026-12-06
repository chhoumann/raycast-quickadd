# QuickAdd for Obsidian Changelog

## [Hotkeys for choices] - {PR_MERGE_DATE}

- Switch Vault, in the choice list's actions, shows another vault's choices when several vaults have QuickAdd. Pin a choice from there and its Quicklink runs in that vault.
- A pinned choice keeps one loading view until its first prompt, where it used to flash a list, a form, and a list.
- The README has the steps for giving a choice its own hotkey, and Run QuickAdd Choice's description points to them.

## [Clearer errors] - {PR_MERGE_DATE}

- A vault where QuickAdd is not enabled now says so at once. Before, the extension waited 20 seconds and then said Obsidian did not open the vault.
- A Quicklink whose choice was deleted says so and offers the full list. Before, it waited 20 seconds.
- A Mac where Obsidian was never opened shows what to install instead of an error screen.
- When QuickAdd is still loading in an open vault, the extension waits for it without bringing Obsidian to the front.
- Error screens have Try Again (⌘R), Open Obsidian (⌘O), and Open Extension Preferences.
- Reload Choices (⌘R) fetches the choice list again.
- The current-note picker shows why notes did not load, and Reload Notes (⌘R) fetches them again.

## [Field descriptions] - 2026-10-13

- A field's description is now visible on the form: as the placeholder of a text or number field that has none, otherwise as a line above the field. Before, it hid behind the field's info icon. Thanks to @ievlevpn.

## [Initial Version] - 2026-10-13

- Run any QuickAdd choice from Raycast and answer its prompts in native Raycast forms and lists.
- Quick Capture sends text to a capture choice of your choosing.
- Capture Selection sends the text selected in the frontmost app to a capture choice.
- Capture Clipboard sends the clipboard text to a capture choice.
- Typing `[[` in a text field completes notes and aliases, and `#` completes tags.
- Pin any choice as a Quicklink to run it from root search or a hotkey.
- Finds the vault that has QuickAdd, and opens it in Obsidian when it is closed.
- Run in Obsidian runs a choice with QuickAdd's own modals.
