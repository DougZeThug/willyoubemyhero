import { createFileRoute, Navigate } from "@tanstack/react-router";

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
  // `replace`, so the vault overwrites this entry rather than sitting in front
  // of it: a pushed redirect puts "/" one Back press away, where it redirects
  // forward again and the Back button on the shared URL does nothing.
  component: () => <Navigate to="/players" replace />,
});
