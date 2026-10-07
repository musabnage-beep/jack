/**
 * Reads a text field out of a submitted form.
 *
 * `FormData.get` can hand back a `File`, and stringifying one yields
 * "[object Object]" - a value that parses to `NaN` on a number field but would
 * sail through a `.trim()` on a text field and be stored verbatim. Anything that
 * is not already a string is treated as absent instead.
 */
export function formText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value.trim() : '';
}
