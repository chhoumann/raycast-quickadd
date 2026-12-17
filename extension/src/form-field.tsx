import { Form, useNavigation } from "@raycast/api";
import { useRef, useState } from "react";
import { LinkPicker, TagPicker } from "./completion-pickers.tsx";
import { openCompletion } from "./lib/completion.ts";
import type { FieldSpec } from "./lib/fields.ts";
import type { Vault } from "./lib/vaults.ts";

export function customItemId(id: string): string {
  return `${id}-custom`;
}

function parseDate(value: string | undefined): Date | undefined {
  const date = value ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

export function FieldControl({
  spec,
  vault,
  id,
  error,
  onChange,
}: {
  spec: FieldSpec;
  vault: Vault;
  id: string;
  error?: string;
  onChange: () => void;
}) {
  return (
    <>
      {spec.description && <Form.Description text={spec.description} />}
      <Control
        spec={spec}
        vault={vault}
        id={id}
        error={error}
        onChange={onChange}
      />
    </>
  );
}

function Control({
  spec,
  vault,
  id,
  error,
  onChange,
}: {
  spec: FieldSpec;
  vault: Vault;
  id: string;
  error?: string;
  onChange: () => void;
}) {
  const title = spec.optional ? `${spec.label} (Optional)` : spec.label;
  const common = { id, title, error, onChange };

  switch (spec.kind) {
    case "text":
      return <TextControl {...common} spec={spec} vault={vault} />;
    case "number":
      return (
        <ControlledTextField
          {...common}
          placeholder={spec.placeholder ?? "Number"}
          defaultValue={spec.defaultValue}
        />
      );
    case "date":
      return (
        <Form.DatePicker
          {...common}
          defaultValue={parseDate(spec.defaultValue)}
          type={
            spec.withTime
              ? Form.DatePicker.Type.DateTime
              : Form.DatePicker.Type.Date
          }
        />
      );
    case "select": {
      const listed = spec.options.some((o) => o.value === spec.defaultValue);
      return (
        <>
          <Form.Dropdown
            {...common}
            defaultValue={listed ? spec.defaultValue : undefined}
          >
            {spec.notePicker && (
              <Form.Dropdown.Item
                value=""
                title={spec.optional ? "None" : "Select..."}
              />
            )}
            {spec.options.map((option, index) => (
              <Form.Dropdown.Item
                key={`${option.value}-${index}`}
                value={option.value}
                title={option.title}
              />
            ))}
          </Form.Dropdown>
          {spec.allowCustom && (
            <ControlledTextField
              id={customItemId(id)}
              title={`${spec.label} (Custom)`}
              placeholder="Overrides the selection above"
              defaultValue={listed ? undefined : spec.defaultValue}
              onChange={onChange}
            />
          )}
        </>
      );
    }
    case "multi":
      return (
        <>
          <Form.TagPicker {...common} defaultValue={spec.preselected}>
            {spec.options.map((option, index) => (
              <Form.TagPicker.Item
                key={`${option.value}-${index}`}
                value={option.value}
                title={option.title}
              />
            ))}
          </Form.TagPicker>
          {spec.allowCustom && (
            <ControlledTextField
              id={customItemId(id)}
              title={`${spec.label} (Custom)`}
              placeholder="Comma-separated values"
              onChange={onChange}
            />
          )}
        </>
      );
  }
}

// Controlled: Raycast clears an uncontrolled text field when the form
// re-renders with its error, so a rejected value would vanish.
function ControlledTextField({
  defaultValue,
  onChange,
  ...item
}: {
  defaultValue?: string;
  placeholder: string;
  id: string;
  title: string;
  error?: string;
  onChange: () => void;
}) {
  const [value, setValue] = useState(defaultValue ?? "");
  return (
    <Form.TextField
      {...item}
      value={value}
      onChange={(next) => {
        onChange();
        setValue(next);
      }}
    />
  );
}

function TextControl({
  spec,
  vault,
  onChange,
  ...item
}: {
  spec: Extract<FieldSpec, { kind: "text" }>;
  vault: Vault;
  id: string;
  title: string;
  error?: string;
  onChange: () => void;
}) {
  const [value, setValue] = useState(spec.defaultValue ?? "");
  const ref = useRef<Form.TextField>(null);
  const { push, pop } = useNavigation();
  // Raycast leaves the form unfocused after a pushed view pops.
  const focus = () => ref.current?.focus();

  function handleChange(next: string) {
    onChange();
    setValue(next);
    openCompletion(value, next, {
      push,
      pop,
      focus,
      setValue,
      link: (pick) => (
        <LinkPicker vault={vault} onPick={(item) => pick(item.text)} />
      ),
      tag: (pick) => (
        <TagPicker vault={vault} onPick={(item) => pick(item.tag)} />
      ),
    });
  }

  const props = {
    ...item,
    ref,
    placeholder: spec.placeholder,
    value,
    onChange: handleChange,
  };
  return spec.multiline ? (
    <Form.TextArea {...props} />
  ) : (
    <Form.TextField {...props} />
  );
}
