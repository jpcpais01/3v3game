/** Light haptic feedback where supported (Android Chrome); silently ignored elsewhere. */
let enabled = localStorage.getItem('3v3.haptics') !== '0';
export function buzz(pattern: number | number[]) {
  if (!enabled) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not allowed */
  }
}
export function setHaptics(on: boolean) {
  enabled = on;
  localStorage.setItem('3v3.haptics', on ? '1' : '0');
}
export function hapticsOn() {
  return enabled;
}
