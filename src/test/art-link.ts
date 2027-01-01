// What a secret art link points at, for tests. The signature is not checked here:
// secret-art.server.test.ts is where the route's own checks are proved.
export function artTarget(url: string | null | undefined): string | null {
  if (!url) return null;
  const payload = url.replace("/api/card-art/", "").split("~")[0] ?? "";
  const parts = JSON.parse(Buffer.from(payload, "base64url").toString()) as string[];
  return parts[3] ?? null;
}

/** The same for every link in an answer, which is what "nothing else was handed out" reads. */
export function artTargets(answer: unknown): string[] {
  const links = JSON.stringify(answer).match(/\/api\/card-art\/[\w-]+~[\w-]+/g) ?? [];
  return links.map((link) => artTarget(link) ?? "");
}
