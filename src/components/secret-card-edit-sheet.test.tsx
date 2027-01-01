import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";
import { useAdminAction } from "@/hooks/use-admin-action";
import { deleteSecretCard, updateSecretCard } from "@/lib/secret-cards.functions";
import { createQueryWrapper } from "@/test/query";
import { SecretCardEditSheet } from "./secret-card-edit-sheet";

vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/secret-cards.functions", () => ({
  deleteSecretCard: vi
    .fn()
    .mockResolvedValue({ ok: false, reason: "has_pulls", deactivated: true }),
  updateSecretCard: vi.fn().mockResolvedValue({ ok: true }),
  uploadSecretCardArt: vi.fn(),
}));
vi.mock("./pull-subjects", () => ({ FeaturedPeople: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function edit(active = true) {
  const { wrapper } = createQueryWrapper();
  const onClose = vi.fn();
  function Editor() {
    const { busy, run } = useAdminAction();
    return (
      <SecretCardEditSheet
        card={{
          id: "alpha",
          name: "Alpha",
          active,
          flavour: null,
          foil: "nebula",
          borderFx: "none",
          collection: null,
          weight: 100,
          hasArt: true,
          artUrl: null,
          hasDepth: false,
          hasIntro: false,
          people: [],
          aliases: [],
          cardText: null,
          waiting: false,
          ownerCount: 1,
        }}
        claimedMembers={2}
        roster={[]}
        sets={[]}
        pickerSets={[]}
        busy={busy}
        run={run}
        onSaveLook={vi.fn()}
        onClose={onClose}
      />
    );
  }
  render(<Editor />, { wrapper });
  return { user: userEvent.setup(), onClose };
}

const remove = "Remove from the set";

describe("secret card removal", () => {
  it("focuses Cancel and only retires the named card after confirmation", async () => {
    const { user, onClose } = edit();
    const trigger = screen.getByRole("button", { name: remove });
    await user.click(trigger);
    const prompt = screen.getByRole("alertdialog", { name: 'Remove "Alpha" from the set?' });
    expect(prompt).toHaveAccessibleDescription(
      "Anyone who already pulled it keeps it in their vault.",
    );
    const cancel = within(prompt).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    await user.click(cancel);
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(deleteSecretCard).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(trigger);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: remove }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(deleteSecretCard).toHaveBeenCalledExactlyOnceWith({ data: { id: "alpha" } });
    expect(toast.success).toHaveBeenCalledWith(
      "Retired — it stays in the vaults of whoever pulled it",
    );
  });

  it("keeps the editor open if removal fails", async () => {
    vi.mocked(deleteSecretCard).mockRejectedValueOnce(new Error("Could not remove Alpha"));
    const { user, onClose } = edit();
    await user.click(screen.getByRole("button", { name: remove }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: remove }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not remove Alpha"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: remove })).toBeEnabled();
  });

  it("restores a retired card directly", async () => {
    const { user } = edit(false);
    expect(screen.queryByRole("button", { name: remove })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Put it back in the set" }));
    expect(updateSecretCard).toHaveBeenCalledExactlyOnceWith({
      data: { id: "alpha", active: true },
    });
    expect(deleteSecretCard).not.toHaveBeenCalled();
  });
});
