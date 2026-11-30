export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x')) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return NAMED_ENTITIES[body] ?? match;
  });
}

/**
 * A deliberately small XML parser, enough for test reports: elements, attributes, text,
 * CDATA, comments and processing instructions. It does not handle DTDs or namespaces.
 * It keeps the project free of runtime dependencies.
 */
export function parseXml(input: string): XmlElement {
  const document: XmlElement = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlElement[] = [document];
  const current = (): XmlElement => stack[stack.length - 1] ?? document;
  let i = 0;

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      current().text += decodeEntities(input.slice(i));
      break;
    }
    if (lt > i) current().text += decodeEntities(input.slice(i, lt));

    if (input.startsWith('<!--', lt)) {
      i = skipPast(input, '-->', lt + 4, 'comment');
      continue;
    }
    if (input.startsWith('<![CDATA[', lt)) {
      const end = input.indexOf(']]>', lt + 9);
      if (end === -1) throw new Error('Invalid XML: unterminated CDATA section');
      current().text += input.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (input.startsWith('<?', lt)) {
      i = skipPast(input, '?>', lt + 2, 'processing instruction');
      continue;
    }
    if (input.startsWith('<!', lt)) {
      i = skipPast(input, '>', lt + 2, 'declaration');
      continue;
    }

    const gt = findTagEnd(input, lt);
    const raw = input.slice(lt + 1, gt);
    i = gt + 1;

    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim();
      const open = stack.pop();
      if (!open || open === document || open.name !== name) {
        throw new Error(`Invalid XML: unexpected closing tag </${name}>`);
      }
      continue;
    }

    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const name = /^[^\s/>]+/.exec(body)?.[0];
    if (!name) throw new Error(`Invalid XML: malformed tag at offset ${lt}`);
    const element: XmlElement = { name, attrs: parseAttributes(body.slice(name.length)), children: [], text: '' };
    current().children.push(element);
    if (!selfClosing) stack.push(element);
  }

  if (stack.length !== 1) throw new Error(`Invalid XML: unclosed tag <${current().name}>`);
  const root = document.children[0];
  if (!root) throw new Error('Invalid XML: the document has no root element');
  return root;
}

export function childrenNamed(element: XmlElement, ...names: string[]): XmlElement[] {
  return element.children.filter((child) => names.includes(child.name));
}

function skipPast(input: string, terminator: string, from: number, what: string): number {
  const end = input.indexOf(terminator, from);
  if (end === -1) throw new Error(`Invalid XML: unterminated ${what}`);
  return end + terminator.length;
}

function findTagEnd(input: string, start: number): number {
  let quote: string | null = null;
  for (let j = start + 1; j < input.length; j++) {
    const ch = input[j];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return j;
    }
  }
  throw new Error(`Invalid XML: unterminated tag at offset ${start}`);
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of source.matchAll(pattern)) {
    const key = match[1];
    if (key) attrs[key] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}
