import { TEXT_PARAMS, type TextKey } from "../../application";
import texts from "./ru.localization.json";

const PLACEHOLDER = /\{(\w+)\}/g;

export function t(key: TextKey, params: Record<string, string | number> = {}): string {
  return texts[key].replace(PLACEHOLDER, (_match, name: string) => {
    if (!(name in params)) throw new Error(`text "${key}": no value for {${name}}`);
    return String(params[name]);
  });
}

export function assertTextsValid(): void {
  for (const key of Object.keys(TEXT_PARAMS) as TextKey[]) {
    const template: unknown = texts[key];
    if (typeof template !== "string" || template.trim() === "") {
      throw new Error(`text "${key}" is missing or empty in ru.localization.json`);
    }
    const allowed: readonly string[] = TEXT_PARAMS[key];
    for (const [, name] of template.matchAll(PLACEHOLDER)) {
      if (!allowed.includes(name!)) {
        throw new Error(
          `text "${key}": unknown placeholder {${name}} (available: ${allowed.map((p) => `{${p}}`).join(", ") || "none"})`,
        );
      }
    }
  }
}
