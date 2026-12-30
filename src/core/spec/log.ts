function isDebugEnabled(): boolean {
  const level = process.env.LOG_LEVEL?.trim().toLowerCase();
  const rawDebug = process.env.DEBUG?.trim().toLowerCase();
  const debugEnv =
    Boolean(rawDebug) &&
    rawDebug !== '0' &&
    rawDebug !== 'false' &&
    rawDebug !== 'off' &&
    rawDebug !== 'no';
  return level === 'debug' || debugEnv;
}

export function logDebug(message: string, data?: Record<string, unknown>): void {
  if (!isDebugEnabled()) return;
  if (data) {
    console.error(`[aif:spec] DEBUG ${message} ${JSON.stringify(data)}`);
  } else {
    console.error(`[aif:spec] DEBUG ${message}`);
  }
}
