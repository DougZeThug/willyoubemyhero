import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      // Mirrors __root: this route only redirects to the vault, but a link
      // shared to "/" is the one people actually paste, so it is what a preview
      // card is built from.
      { title: "Nobody Famous — The Vault" },
      {
        name: "description",
        content:
          "Open a daily pack of people you know. Collect friends, family and pets, then trade with your group.",
      },
      { property: "og:title", content: "Nobody Famous — The Card Game" },
      { property: "og:type", content: "website" },
      {
        property: "og:description",
        content:
          "Open a daily pack of people you know. Collect friends, family and pets, then trade with your group.",
      },
    ],
  }),
  // Resolve before rendering, including on the server: Navigate waited for
  // hydration before even discovering the Vault's content and image requests.
  // Keep replace so Back never lands on a redirect loop.
  beforeLoad: () => {
    throw redirect({ to: "/players", replace: true });
  },
});
