// A stand-in for @raycast/api that renders every component as a host element,
// with `actions` and `searchBarAccessory` as children so a test can reach them.
import {
  type ReactNode,
  createContext,
  createElement,
  useContext,
  useState,
} from "react";

type Props = Record<string, unknown> & { children?: ReactNode };

export const log = {
  toasts: [] as { style?: string; title: string; message?: string }[],
  huds: [] as string[],
  opened: [] as string[],
  preferencesOpened: 0,
  prefs: {} as Record<string, unknown>,
};

function host(name: string) {
  return ({ actions, searchBarAccessory, children, ...rest }: Props) =>
    createElement(
      name,
      rest,
      searchBarAccessory as ReactNode,
      actions as ReactNode,
      children,
    );
}

const Nav = createContext<{
  push: (view: ReactNode) => void;
  pop: () => void;
}>({ push: () => {}, pop: () => {} });

/** Renders the top of a navigation stack, as Raycast does. */
export function NavRoot({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<ReactNode[]>([]);
  const nav = {
    push: (view: ReactNode) => setStack((s) => [...s, view]),
    pop: () => setStack((s) => s.slice(0, -1)),
  };
  return createElement(
    Nav.Provider,
    { value: nav },
    // Lower views stay mounted, hidden, the way Raycast keeps them.
    createElement("Hidden", { hidden: stack.length > 0 }, children),
    ...stack.map((view, index) =>
      createElement(
        "Hidden",
        { key: index, hidden: index < stack.length - 1 },
        view,
      ),
    ),
  );
}

export const useNavigation = () => useContext(Nav);

const action = (kind: string) => (props: Props) =>
  createElement("Action", { kind, ...props });

export const Action = Object.assign(action("plain"), {
  Push: ({ target, ...props }: Props) => {
    const { push } = useNavigation();
    return createElement("Action", {
      kind: "push",
      ...props,
      onAction: () => push(target as ReactNode),
    });
  },
  Open: ({ target, ...props }: Props) =>
    createElement("Action", {
      kind: "open",
      target,
      ...props,
      onAction: () => log.opened.push(String(target)),
    }),
  CreateQuicklink: action("quicklink"),
  CopyToClipboard: action("copy"),
  SubmitForm: action("submit"),
  Style: { Destructive: "destructive", Regular: "regular" },
});

export const ActionPanel = Object.assign(host("ActionPanel"), {
  Section: host("ActionPanel.Section"),
});

export const List = Object.assign(host("List"), {
  Item: host("List.Item"),
  Section: host("List.Section"),
  EmptyView: host("List.EmptyView"),
  Dropdown: Object.assign(host("List.Dropdown"), {
    Item: host("List.Dropdown.Item"),
  }),
});

export const Form = Object.assign(host("Form"), {
  TextField: host("Form.TextField"),
  TextArea: host("Form.TextArea"),
  Dropdown: Object.assign(host("Form.Dropdown"), {
    Item: host("Form.Dropdown.Item"),
  }),
  TagPicker: Object.assign(host("Form.TagPicker"), {
    Item: host("Form.TagPicker.Item"),
  }),
  DatePicker: Object.assign(host("Form.DatePicker"), {
    Type: { Date: "date", DateTime: "datetime" },
  }),
  Checkbox: host("Form.Checkbox"),
  Description: host("Form.Description"),
});

export const Detail = host("Detail");

const names = (prefix: string) =>
  new Proxy({}, { get: (_target, key) => `${prefix}.${String(key)}` });

export const Icon = names("Icon");
export const Color = names("Color");
export const Keyboard = { Shortcut: { Common: names("Common") } };
export const Toast = { Style: names("Toast") };
export const LaunchType = names("LaunchType");

export async function showToast(options: {
  style?: string;
  title: string;
  message?: string;
}) {
  log.toasts.push(options);
  return { ...options, hide: async () => {} };
}
export async function showHUD(text: string) {
  log.huds.push(text);
}
export async function open(target: string) {
  log.opened.push(target);
}
export async function popToRoot() {}
export async function openExtensionPreferences() {
  log.preferencesOpened++;
}
export function getPreferenceValues() {
  return log.prefs;
}
