/**
 * Text shortened for display: at most `max` characters, then `… (+N chars)` where N is how many
 * were dropped. Text within `max` is returned as it is. Every display cut in `src/` goes through
 * here, so a cut always says that it was cut; a model's input is never cut.
 */
export function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… (+${text.length - max} chars)`;
}
