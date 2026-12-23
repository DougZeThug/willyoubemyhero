import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveBlob } from "./save-blob";

beforeEach(() => {
  vi.useFakeTimers();
  URL.createObjectURL = vi.fn(() => "blob:zip");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.useRealTimers());

it("downloads under the given name, and keeps the file alive while the browser reads it", () => {
  const clicked: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(`${this.download} from ${this.href}`);
  });
  saveBlob(new Blob(["art"]), "secret-card-art.zip");
  expect(clicked).toEqual(["secret-card-art.zip from blob:zip"]);
  vi.advanceTimersByTime(10_000);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:zip");
});
