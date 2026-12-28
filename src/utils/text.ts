/**
 * Strip ANSI OSC/CSI escape sequences and C0/DEL/C1 terminal control characters from untrusted text.
 */
export function stripControlChars(value: string): string {
  return value
    .replace(/(?:\u001B\]|\u009D)[^\u0007\u001B\u009C]*(?:\u0007|\u001B\\|\u009C|$)/g, '')
    .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
}

/**
 * Render untrusted text safely on a single CLI output line without terminal escapes or line breaks.
 */
export function sanitizeTerminalLine(value: string | undefined): string {
  return value === undefined ? '' : stripControlChars(value).replace(/[\r\n\u2028\u2029]+/g, ' ');
}
