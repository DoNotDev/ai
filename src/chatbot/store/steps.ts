// packages/features/ai/src/chatbot/store/steps.ts

/**
 * @fileoverview Steps from a capability's input schema, and the comfort check of an answer
 * @description The store asks a capability's missing fields one step at a time, in schema order,
 * from the JSON Schema `list` returned (or a server `input_required` request). Only the MCP
 * elicitation form subset is steppable: flat string (formats email, uri, date, date-time and the
 * app's named formats), number / integer, boolean, single-select enum (`oneOf` / `anyOf` of
 * `{ const, title }`, or a plain `enum`) and multi-select enum. Anything else is left to the
 * server (it was refused at definition when required and not filled). The answer check is typing
 * comfort only: the server validates every call again. A text step's own `maxLength` is the cap
 * of the field typing its answer (`typedTextMax`).
 *
 * @version 0.1.0
 * @since 0.5.0
 * @author AMBROISE PARK Consulting
 */

import type { ChatStepView, JsonSchema } from '@donotdev/core';

import type { ChatAnswerCheck } from './types';

type Json = Readonly<Record<string, unknown>>;

/**
 * Whether a JSON value is an object (not an array, not null). Shared by the store's modules; the
 * framework exports no such guard (core's and crud's are module-private).
 */
export function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Enum options of a property (titled `oneOf` / `anyOf`, or a plain `enum`), or null. */
function optionsOf(property: Json): { value: unknown; title: string }[] | null {
  const titled = property.oneOf ?? property.anyOf;
  if (Array.isArray(titled) && titled.length > 0 && titled.every((o) => isRecord(o) && 'const' in o))
    return titled.map((o: Json) => ({ value: o.const, title: str(o.title) ?? String(o.const) }));
  if (Array.isArray(property.enum) && property.enum.length > 0)
    return property.enum.map((value: unknown) => ({ value, title: String(value) }));
  return null;
}

/** The step of one property, or null when it is outside the elicitation subset. */
function stepOf(
  field: string,
  property: Json,
  required: boolean,
  formats: Readonly<Record<string, { pattern: string }>>
): ChatStepView | null {
  const base = {
    field,
    title: str(property.title) ?? field,
    ...(typeof property.description === 'string' ? { description: property.description } : {}),
    required,
  };
  const options = optionsOf(property);
  if (options) return { ...base, kind: 'enum', options };
  const bounds = (min: unknown, max: unknown) => ({
    ...(num(min) !== undefined ? { min: num(min) } : {}),
    ...(num(max) !== undefined ? { max: num(max) } : {}),
  });
  switch (property.type) {
    case 'string': {
      const format = str(property.format);
      // a named format's pattern comes from the app (list settings); the property's own wins
      const pattern = str(property.pattern) ?? (format ? formats[format]?.pattern : undefined);
      return {
        ...base,
        kind: 'text',
        ...(format ? { format } : {}),
        ...(pattern ? { pattern } : {}),
        ...bounds(property.minLength, property.maxLength),
      };
    }
    case 'number':
    case 'integer':
      return {
        ...base,
        kind: 'number',
        ...(property.type === 'integer' ? { integer: true as const } : {}),
        ...bounds(property.minimum, property.maximum),
      };
    case 'boolean':
      return { ...base, kind: 'boolean' };
    case 'array': {
      const items = isRecord(property.items) ? optionsOf(property.items) : null;
      return items
        ? { ...base, kind: 'multi', options: items, ...bounds(property.minItems, property.maxItems) }
        : null;
    }
    default:
      return null;
  }
}

/**
 * The steps of an object JSON Schema's fields not yet filled, in schema order. Fields outside the
 * elicitation subset get no step (the server owns them). Optional fields are steps too: the
 * widget offers [Passer] on them.
 *
 * @param schema - A capability's `inputSchema` (from `list`) or an elicitation's `requestedSchema`
 * @param filled - Arguments already known (a field present here gets no step)
 * @param formats - The app's named formats (`orderNumber` → pattern), when `list` provides them
 * @returns One step per missing field
 */
export function stepsFromSchema(
  schema: JsonSchema,
  filled: Readonly<Record<string, unknown>>,
  formats: Readonly<Record<string, { pattern: string }>> = {}
): ChatStepView[] {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const steps: ChatStepView[] = [];
  for (const [field, property] of Object.entries(properties)) {
    if (field in filled || !isRecord(property)) continue;
    const step = stepOf(field, property, required.has(field), formats);
    if (step) steps.push(step);
  }
  return steps;
}

/**
 * Most characters of one typed message: a text step's own `maxLength` (a report's text takes
 * `AI_LIMITS.REPORT_TEXT_MAX`), else the list's `textMax` (what the router takes).
 *
 * @param step - The open step (or the step a summary line edits), if any
 * @param textMax - The list's `settings.textMax`
 * @returns The cap of the field typing it
 */
export function typedTextMax(step: ChatStepView | undefined, textMax: number): number {
  return step?.kind === 'text' && step.max !== undefined ? step.max : textMax;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Whether a text fits a standard elicitation format; an unknown named format is the server's. */
function fitsFormat(format: string | undefined, text: string): boolean {
  switch (format) {
    case 'email':
      return EMAIL.test(text);
    case 'uri':
      return URL.canParse(text) && /^[a-z][a-z0-9+.-]*:/i.test(text);
    case 'date':
      return DATE.test(text) && !Number.isNaN(Date.parse(text));
    case 'date-time':
      return DATE_TIME.test(text) && !Number.isNaN(Date.parse(text));
    default:
      return true;
  }
}

/** The option a press or a typed text names: its value, or its title / value typed (any case). */
function pick(
  options: readonly { value: unknown; title: string }[],
  raw: unknown
): { value: unknown } | null {
  const pressed = options.find((o) => Object.is(o.value, raw));
  if (pressed) return pressed;
  if (typeof raw !== 'string') return null;
  const typed = raw.trim().toLowerCase();
  return (
    options.find(
      (o) => o.title.toLowerCase() === typed || String(o.value).toLowerCase() === typed
    ) ?? null
  );
}

function outside(step: ChatStepView, n: number): boolean {
  return (step.min !== undefined && n < step.min) || (step.max !== undefined && n > step.max);
}

/**
 * Checks one answer to a step and returns the value to store (number parsed, option value for a
 * typed title, text trimmed). An empty answer is [Passer] on an optional step and `required` on a
 * required one: the same rule serves typed text and the skip button. Comfort only: the server
 * checks every call again.
 *
 * @param step - The open step
 * @param raw - A typed text, a pressed option's value, a multi-select array, or undefined (skip)
 * @returns The value, or why it is refused
 */
export function checkAnswer(step: ChatStepView, raw: unknown): ChatAnswerCheck {
  const empty =
    raw === undefined ||
    raw === null ||
    (typeof raw === 'string' && raw.trim() === '') ||
    (Array.isArray(raw) && raw.length === 0);
  if (empty) return step.required ? { ok: false, reason: 'required' } : { ok: true, value: undefined };
  switch (step.kind) {
    case 'text': {
      if (typeof raw !== 'string') return { ok: false, reason: 'format' };
      const text = raw.trim();
      if (outside(step, text.length)) return { ok: false, reason: 'length' };
      if (!fitsFormat(step.format, text)) return { ok: false, reason: 'format' };
      if (step.pattern !== undefined && !new RegExp(step.pattern).test(text))
        return { ok: false, reason: 'pattern' };
      return { ok: true, value: text };
    }
    case 'number': {
      const value =
        typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim().replace(',', '.')) : NaN;
      if (!Number.isFinite(value) || (step.integer && !Number.isInteger(value)))
        return { ok: false, reason: 'format' };
      return outside(step, value) ? { ok: false, reason: 'range' } : { ok: true, value };
    }
    case 'boolean':
      return typeof raw === 'boolean' ? { ok: true, value: raw } : { ok: false, reason: 'option' };
    case 'enum': {
      const option = pick(step.options ?? [], raw);
      return option ? { ok: true, value: option.value } : { ok: false, reason: 'option' };
    }
    case 'multi': {
      const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [raw];
      const values: unknown[] = [];
      for (const part of parts) {
        const option = pick(step.options ?? [], part);
        if (!option) return { ok: false, reason: 'option' };
        if (!values.some((v) => Object.is(v, option.value))) values.push(option.value);
      }
      return outside(step, values.length) ? { ok: false, reason: 'length' } : { ok: true, value: values };
    }
  }
}
