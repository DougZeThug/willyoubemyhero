// What a link to the app says in a group chat. Three of these still had the combine's name on
// them after the app had changed its own, and nothing on a screen would ever have shown it.
import { describe, expect, it } from "vitest";
import { Route as Vault } from "./players.index";
import { Route as Player } from "./players.$id";
import { Route as Pack } from "./players.pack";
import { Route as Market } from "./players.shop";
import { Route as Trade } from "./players.trade";
import { Route as Party } from "./party";

const routes = { Vault, Player, Pack, Market, Trade, Party } as Record<string, { options: { head?: unknown } }>; // prettier-ignore

describe("a link to the app", () => {
  it.each(Object.keys(routes))("says Nobody Famous for %s, and never the combine", (name) => {
    const head = routes[name]!.options.head as () => { meta: Record<string, string>[] };
    const said = head().meta.flatMap((m) =>
      m.title ? [m.title] : m.property === "og:title" ? [m.content!] : [],
    );
    expect(said.length).toBeGreaterThan(0);
    for (const line of said) expect(line).toMatch(/Nobody Famous/);
    expect(JSON.stringify(head().meta)).not.toMatch(/draft combine|be my hero/i);
  });
});
