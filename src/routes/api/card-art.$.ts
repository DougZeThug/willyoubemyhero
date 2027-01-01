import { createFileRoute } from "@tanstack/react-router";

// Secret card art, checked on every download. The rules are in secret-art.server.ts.
export const Route = createFileRoute("/api/card-art/$")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const { serveSecretArt } = await import("@/lib/secret-art.server");
        return serveSecretArt(request, params._splat ?? "");
      },
    },
  },
});
