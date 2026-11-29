"use client";

// A school picker that narrows as you type (B5, 2026-11-28, audit Finding
// 37: the school dropdowns ran 635 options with no way to search). One
// search box above one select; typing narrows the select's options, and
// the picked school always stays in the list so a narrowed search never
// silently changes what is chosen. Every place a school is picked uses
// this, so they all behave the same.

import { useMemo, useState } from "react";
import { Field, SelectField } from "./index";

export interface SchoolOption {
  value: string;
  label: string;
}

export function SchoolPicker({
  name,
  label,
  options,
  value,
  defaultValue,
  onChange,
  placeholder,
  emptyLabel,
  required,
  error,
}: {
  name: string;
  label: string;
  options: readonly SchoolOption[];
  // Controlled, like the target form; or uncontrolled with defaultValue.
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  // The first, unpickable line ("Pick a School").
  placeholder?: string;
  // A pickable blank line ("No School"), for an optional picker.
  emptyLabel?: string;
  required?: boolean;
  error?: string;
}) {
  const [q, setQ] = useState("");
  const [own, setOwn] = useState(defaultValue ?? "");
  const current = value ?? own;
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return options;
    return options.filter((o) => o.value === current || words.every((w) => o.label.toLowerCase().includes(w)));
  }, [q, options, current]);

  return (
    <>
      <Field
        name={`${name}__search`}
        label={`Search ${label}`}
        type="search"
        autoComplete="off"
        placeholder="Type part of the name"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        hint={q ? `${shown.length} of ${options.length} shown` : undefined}
      />
      <SelectField
        name={name}
        label={label}
        error={error}
        required={required}
        value={current}
        onChange={(e) => {
          setOwn(e.target.value);
          onChange?.(e.target.value);
        }}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {emptyLabel && <option value="">{emptyLabel}</option>}
        {shown.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
    </>
  );
}
