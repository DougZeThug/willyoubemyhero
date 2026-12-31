import { BookOpen, Grid3x3, Images, type LucideIcon } from "lucide-react";
import type { VaultView } from "@/lib/vault-layout";

/** The sign and the few words of each way to lay the vault out: in the list, and on its button. */
export const VAULT_LOOKS: Record<VaultView, { icon: LucideIcon; says: string }> = {
  binder: { icon: BookOpen, says: "Pages of clear sleeves" },
  gallery: { icon: Images, says: "One large print at a time" },
  compact: { icon: Grid3x3, says: "Small, to see them all" },
};
