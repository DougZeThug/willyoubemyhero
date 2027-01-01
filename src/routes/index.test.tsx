// What a link-preview crawler reads off "/", the URL people paste; a leaf's meta wins over the
// root's.
import { describe, expect, it } from "vitest";
import { Route as IndexRoute } from "./index";
import { Route as RootRoute } from "./__root";
import { Route as LiveRoute } from "./live";
import { Route as AuthRoute } from "./auth";

type Meta = { name?: string; property?: string; content?: string };

const metaOf = (route: { options: { head?: unknown } }): Meta[] => {
  const head = route.options.head as (() => { meta?: Meta[] }) | undefined;
  return head?.().meta ?? [];
};

const content = (meta: Meta[], key: string) =>
  meta.find((m) => m.name === key || m.property === key)?.content;

describe('the head of "/"', () => {
  it("leaves the picture of the link to the root, which has one", () => {
    // It asked for a small card from before there was a picture, and a leaf's word wins.
    expect(content(metaOf(IndexRoute), "twitter:card")).toBeUndefined();
    expect(content(metaOf(RootRoute), "twitter:card")).toBe("summary_large_image");
  });

  it("only ever asks for a large card where an og:image goes with it", () => {
    // A large card with no image renders as a big empty rectangle in the chat.
    for (const route of [IndexRoute, RootRoute, LiveRoute, AuthRoute]) {
      const meta = metaOf(route);
      if (content(meta, "twitter:card") === "summary_large_image") {
        expect(content(meta, "og:image")).toBeTruthy();
      }
    }
  });
});
