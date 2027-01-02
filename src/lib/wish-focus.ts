let target: { scope: string; focus: string; until: number } | null = null;
export function rememberPrint(scope: string, focus: string) {
  target = { scope, focus, until: Date.now() + 15000 };
}
export function takePrint() {
  const current = target;
  target = null;
  return current && current.until > Date.now() ? current : null;
}
