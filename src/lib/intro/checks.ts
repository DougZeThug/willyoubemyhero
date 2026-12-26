// What a file's header is checked with. Each throws on the first thing that is out of place, and
// whoever reads the file catches it.
export type Json = Record<string, unknown>;

export function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`introduction file: ${what}`);
}

export function object(v: unknown, what: string): Json {
  need(typeof v === "object" && v !== null && !Array.isArray(v), what);
  return Object.fromEntries(Object.entries(v));
}

export function list(v: unknown, what: string): unknown[] {
  need(Array.isArray(v), what);
  return v;
}

export function number(v: unknown, low: number, high: number, what: string): number {
  need(typeof v === "number" && v >= low && v <= high, what);
  return v;
}

export function text(v: unknown, what: string): string {
  need(typeof v === "string" && v.trim() !== "" && v.length <= 60, what);
  return v;
}

export function maybe<T>(v: unknown, read: (v: unknown) => T): T | undefined {
  return v === undefined ? undefined : read(v);
}

export function yes(v: unknown, what: string): boolean {
  need(v === true || v === false, what);
  return v;
}
