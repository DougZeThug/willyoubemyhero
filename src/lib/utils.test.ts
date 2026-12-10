import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { cn, FONT_SIZE_TOKENS } from "./utils";

describe("cn", () => {
  it("keeps a type-scale token beside a colour class", () => {
    // Default tailwind-merge read `text-label` as a colour and dropped it from every card surface.
    expect(cn("text-label font-bold", "text-muted-foreground")).toContain("text-label");
    expect(cn("text-meta font-semibold text-muted-foreground")).toContain("text-meta");
    expect(cn("text-badge", "text-primary")).toContain("text-badge");
    expect(cn("text-card-name text-primary")).toContain("text-card-name");
  });

  it("keeps an arbitrary font size beside a colour class", () => {
    // An arbitrary cqw size is outside FONT_SIZE_TOKENS; tailwind-merge must keep reading it as a
    // length, or the column shrinks on a face no unit test renders.
    expect(cn("text-[clamp(8px,3.75cqw,12px)]", "text-primary")).toBe(
      "text-[clamp(8px,3.75cqw,12px)] text-primary",
    );
    expect(cn("text-[clamp(10px,4cqw,13px)] font-bold", "text-warn")).toContain(
      "text-[clamp(10px,4cqw,13px)]",
    );
    // The other half: an arbitrary size is still a size, so a token beats it.
    expect(cn("text-[clamp(8px,3.75cqw,12px)]", "text-label")).toBe("text-label");
  });

  it("keeps a border width beside a border colour", () => {
    // Width and colour are separate groups; collapsing them would silently unborder every station
    // button.
    expect(cn("rounded-md border p-3 text-left", "border-primary/40 bg-primary/10")).toBe(
      "rounded-md border p-3 text-left border-primary/40 bg-primary/10",
    );
  });

  it("still lets one size win over another", () => {
    expect(cn("text-label", "text-badge")).toBe("text-badge");
    expect(cn("text-xs", "text-meta")).toBe("text-meta");
    // DrawerDescription bakes in `text-sm`, so callers rely on the token arriving second and
    // winning.
    expect(cn("text-sm text-muted-foreground", "text-meta")).toContain("text-meta");
    expect(cn("text-sm text-muted-foreground", "text-meta")).not.toContain("text-sm");
  });

  it("lets a caller override a spacing token, and the other way round", () => {
    // Both directions: `px-page-x` matches no pattern so both survive, and the token sorts last and
    // paints.
    expect(cn("px-page-x", "px-6")).toBe("px-6");
    expect(cn("px-4", "px-page-x")).toBe("px-page-x");
    expect(cn("gap-2", "gap-grid-gap")).toBe("gap-grid-gap");
    expect(cn("space-y-4", "space-y-section-gap")).toBe("space-y-section-gap");
    // Still a different axis from `p-*`, which is a conflict pair rather than a
    // dedupe pair and has to keep both.
    expect(cn("p-4", "px-page-x")).toBe("p-4 px-page-x");
    expect(cn("px-page-x", "sm:px-6")).toBe("px-page-x sm:px-6");
  });

  it("still merges everything it always did", () => {
    // A variable rather than a literal `false`: the point is that clsx drops a
    // falsy branch, and eslint reads `false && x` as a constant expression.
    const hidden = false;
    expect(cn("px-2", "px-3")).toBe("px-3");
    expect(cn("text-xs text-muted-foreground")).toBe("text-xs text-muted-foreground");
    expect(cn("flex", hidden && "hidden", undefined, "gap-2")).toBe("flex gap-2");
  });
});

/** Every `--text-*` size token @theme declares, without the line-height twins. */
function declaredTokens(): string[] {
  // cwd rather than import.meta.url: this file runs in the jsdom project,
  // where import.meta.url is not a file: URL and node:fs refuses it.
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  // Only the size tokens: the paired --text-*--line-height entries are not
  // classes and have no bearing on the merge.
  return [...css.matchAll(/^\s*--text-([a-z-]+):/gm)]
    .map((m) => m[1])
    .filter((name) => !name.endsWith("--line-height"));
}

describe("the font-size token list", () => {
  it("covers every --text-* token in the stylesheet", () => {
    // cn() needs this list to match @theme: a missing token is dropped as a colour, everywhere at
    // once.
    const declared = declaredTokens();
    expect(declared.length).toBeGreaterThan(0);

    // Through cn, since surviving beside a colour is the defect; the list itself is checked
    // separately.
    for (const name of declared) {
      expect(cn(`text-${name}`, "text-muted-foreground"), name).toContain(`text-${name}`);
    }
  });

  it("holds nothing the stylesheet no longer declares", () => {
    // The other half: a name left after its token is deleted is never visited above and fails
    // nowhere else.
    expect([...FONT_SIZE_TOKENS].sort()).toEqual([...declaredTokens()].sort());
  });
});
