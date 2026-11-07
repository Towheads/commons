/** One thing wrong with a file. `field` is the front-matter field or the part of the layout. */
export interface ValidationError {
  file: string;
  field: string;
  rule: string;
  message: string;
}

export type ValidationResult = { ok: true } | { ok: false; errors: ValidationError[] };

/** The rule of an error for a path that could not be read; the CLI exits 2 on it. */
export const UNREADABLE = "unreadable";

export function result(errors: ValidationError[]): ValidationResult {
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function err(file: string, field: string, rule: string, message: string): ValidationError {
  return { file, field, rule, message };
}

/** A topic or thread folder name: lowercase letters, digits and hyphens. */
export const FOLDER_NAME = /^[a-z0-9-]+$/;

export function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
