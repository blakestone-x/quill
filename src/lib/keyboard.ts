// The first or last keydown of an IME session can carry the processing
// code 229 before isComposing turns on or after it turns off.
export function isCompositionKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}
