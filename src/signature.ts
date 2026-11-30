export type ErrorCategory = 'crash' | 'network' | 'assertion' | 'timeout' | 'other';

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/**
 * Reduces an error message to a stable signature, so that the same failure groups together
 * even when it carries changing values: numbers, ids, timestamps, hashes, IPs or URL paths.
 * Keeps the first two meaningful lines; for Playwright that is usually the error and the locator.
 */
export function errorSignature(message: string): string {
  const lines = message
    .replace(ANSI, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^at\s/.test(line) && !/^Call log:?$/i.test(line));
  return normalize(lines.slice(0, 2).join(' | ')).slice(0, 160);
}

function normalize(text: string): string {
  return text
    .replace(/(https?:\/\/[^/\s'"`)]+)\/[^\s'"`)]*/g, '$1/…')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/g, '<timestamp>')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '<date>')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, '<hex>')
    // Numbers become <n>, except a port right after an IP: the port says which service is down.
    .replace(/(?<!\d)(?<!<ip>:)\d+(\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Coarse category of an error, from the raw message. Order matters: the first match wins. */
export function categorize(message: string): ErrorCategory {
  if (/Target (page, context or browser )?(has been )?closed|browser has (been )?(closed|disconnected)|\bcrash(ed)?\b|SIGSEGV|SIGTRAP|SIGKILL|out of memory/i.test(message)) {
    return 'crash';
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|socket hang up|\b50[234]\b|Bad Gateway|Service Unavailable/i.test(message)) {
    return 'network';
  }
  // Playwright web-first assertions mention a timeout too; they are still assertions.
  if (/expect\(|AssertionError|\bassert\.|Expected:/.test(message)) return 'assertion';
  if (/timeout|timed out/i.test(message)) return 'timeout';
  return 'other';
}
