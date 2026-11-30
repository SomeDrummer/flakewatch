export interface OwnerRule {
  pattern: string;
  owners: string[];
  regex: RegExp;
}

/** Parses a GitHub CODEOWNERS file. As on GitHub, the last matching rule wins. */
export function parseCodeowners(text: string): OwnerRule[] {
  const rules: OwnerRule[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/(^|\s)#.*$/, '').trim();
    if (line === '') continue;
    const [pattern, ...owners] = line.split(/\s+/);
    if (!pattern) continue;
    rules.push({ pattern, owners, regex: globToRegExp(pattern) });
  }
  return rules;
}

export function ownersFor(rules: OwnerRule[], path: string): string[] {
  const normalized = path.replace(/^\.?\//, '');
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (rule && rule.regex.test(normalized)) return rule.owners;
  }
  return [];
}

/**
 * gitignore-style matching: a pattern with a slash (other than a trailing one) is anchored at the
 * repository root, otherwise it matches at any depth. A pattern also matches everything below it.
 */
export function globToRegExp(pattern: string): RegExp {
  let body = pattern;
  const anchored = body.startsWith('/') || body.slice(0, -1).includes('/');
  if (body.startsWith('/')) body = body.slice(1);
  if (body.endsWith('/')) body = body.slice(0, -1);

  let source = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? '';
    if (ch === '*') {
      if (body[i + 1] === '*') {
        if (body[i + 2] === '/') {
          source += '(?:.*/)?';
          i += 2;
        } else {
          source += '.*';
          i += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (ch === '?') {
      source += '[^/]';
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`${anchored ? '^' : '(?:^|/)'}${source}(?:/.*)?$`);
}
