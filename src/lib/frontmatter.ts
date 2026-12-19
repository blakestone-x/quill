// Minimal YAML frontmatter parser/stringifier.
// Recognizes flat keys with scalar or array values; not a general YAML parser.

export interface ParsedMarkdown {
  meta: Record<string, unknown>;
  body: string;
  flatFields?: { key: string; line: string }[];
}

const FLAT_KEY_VALUE = /^([\w-]+):\s*(.*)$/;

export function parseMarkdown(text: string): ParsedMarkdown {
  // Match textarea offsets and agent heading boundaries even after a Windows
  // editor rewrites the file. Normalize before consuming the closing newline.
  text = text.replace(/\r\n?/g, '\n');
  if (!text.startsWith('---\n')) return { meta: {}, body: text };
  const afterOpening = text.slice(4);
  const closing = /(?:^|\n)---(?:\n|$)/.exec(afterOpening);
  if (!closing) return { meta: {}, body: text };
  const yamlBlock = afterOpening.slice(0, closing.index);
  // Two thematic breaks can enclose ordinary Markdown. If the block isn't
  // the flat metadata format we can read and write, keep the text intact.
  const lines = yamlBlock.split('\n');
  if (lines.some((line) =>
    line.trim() && !line.trimStart().startsWith('#') && !FLAT_KEY_VALUE.test(line)
  )) return { meta: {}, body: text };
  const meta = parseFlatYaml(yamlBlock);
  // Empty blocks and Markdown headings also look like YAML comments.
  if (!Object.keys(meta).length) return { meta: {}, body: text };
  return {
    meta,
    body: afterOpening.slice(closing.index + closing[0].length),
    flatFields: lines.flatMap(line => {
      const match = FLAT_KEY_VALUE.exec(line);
      return match ? [{ key: match[1], line }] : [];
    })
  };
}

export function buildMarkdown(meta: Record<string, unknown>, body: string, extraFlatFields: readonly string[] = []): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined || v === null) continue;
    lines.push(`${k}: ${yamlValue(v)}`);
  }
  for (const line of extraFlatFields) lines.push(line);
  lines.push('---', '');
  return lines.join('\n') + body;
}

function parseFlatYaml(yaml: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const rawLine of yaml.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(FLAT_KEY_VALUE);
    if (!m) continue;
    out[m[1]] = parseValue(m[2]);
  }
  return out;
}

function parseValue(raw: string): unknown {
  const v = raw.trim();
  if (v === '') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    try {
      return JSON.parse(v);
    } catch {
      // Older notes may use unquoted tags, e.g. [work, home].
    }
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => parseValue(s.trim()));
  }
  return v;
}

function yamlValue(v: unknown): string {
  // JSON strings and arrays are valid YAML flow values. Quoting strings prevents
  // titles like 007 or null from changing type and keeps commas inside tags.
  if (Array.isArray(v) || typeof v === 'boolean' || typeof v === 'number') return JSON.stringify(v);
  return JSON.stringify(String(v));
}
