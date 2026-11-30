export function percent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function duration(minutes: number): string {
  if (minutes < 1) return '<1 min';
  if (minutes < 90) return `${Math.round(minutes)} min`;
  return `${(minutes / 60).toFixed(1)} h`;
}

export function day(iso: string): string {
  return iso.slice(0, 10);
}

export function dateTime(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Makes text safe inside a Markdown table cell. */
export function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/** Inline code that survives backticks in the content. */
export function code(text: string, max = 90): string {
  const clipped = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  const fence = clipped.includes('`') ? '``' : '`';
  return `${fence}${cell(clipped)}${fence}`;
}
