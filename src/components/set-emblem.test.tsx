// A finished set's badge: off a card they hold, and the same card every time.
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { SetEmblem } from "./set-emblem";
import type { OwnedSecret } from "@/lib/secret-cards";

const card = (id: string, collection: string, artUrl: string | null = `/${id}.webp`) =>
  ({ id, collection, artUrl }) as OwnedSecret;

const badge = (collection: string, cards: OwnedSecret[]) =>
  render(<SetEmblem collection={collection} name="Porch Lights" cards={cards} />).container;

describe("SetEmblem", () => {
  it("wears one card of its own set, whatever order they are held in", () => {
    const held = [card("c", "porch"), card("b", "porch"), card("a", "pets"), card("d", "porch")];
    for (const cards of [held, [...held].reverse()])
      expect(badge("porch", cards).querySelector("img")).toHaveAttribute("src", "/b.webp");
    expect(badge("pets", held).querySelector("img")).toHaveAttribute("src", "/a.webp");
  });

  it("is the set's initials once no card of it is held, or none has art", () => {
    for (const cards of [[], [card("a", "porch", null)], [card("a", "pets")]]) {
      const it = badge("porch", cards);
      expect(it.querySelector("img")).toBeNull();
      expect(it).toHaveTextContent("PL");
    }
  });
});
