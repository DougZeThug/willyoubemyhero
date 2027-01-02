import { useAdminMenu } from "@/hooks/use-admin-menu";
import { useCommunity } from "@/hooks/use-community";
import { Link } from "@tanstack/react-router";
import { Settings2, Award, ChevronRight, IdCard, Newspaper, type LucideIcon } from "lucide-react";
import { DeviceSettings } from "@/components/device-settings";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import type { NavTab } from "@/lib/nav";

/** What each game-day row is for. The bar only ever had room for its name. */
const EVENT_HINT: Record<string, string> = {
  board: "Times, stations and the replay",
  league: "Live timing, draft order, awards and the archive",
};

/**
 * Everything that is not the cards: your pass, game day, and this handset's settings.
 *
 * Game day used to hold two of the bar's six tabs all year for one weekend. It is one tap
 * further away now and says what it is for, and the rows still answer to the
 * commissioner's switches, so a row hidden from the bar is not smuggled back in here.
 */
export function SiteMenu({
  open,
  onOpenChange,
  events,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  events: readonly NavTab[];
}) {
  const close = () => onOpenChange(false);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} shouldScaleBackground={false}>
      <DrawerContent className="max-h-[90dvh]">
        <DrawerHeader>
          <DrawerTitle>Nobody Famous</DrawerTitle>
          <DrawerDescription className="sr-only">
            Your pass, game day and the settings kept on this device.
          </DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto px-5 pb-6">
          <nav aria-label="More">
            <MenuLine
              to="/you"
              icon={IdCard}
              label="Your collector pass"
              hint="Player, account, streak and sets"
              onGo={close}
            />
            {open && <CommunityMenuLine close={close} />}
            {open && <AdminMenuLine close={close} />}
            {events.map((row) => (
              <MenuLine
                key={row.to}
                to={row.to}
                icon={row.icon}
                label={row.label}
                hint={EVENT_HINT[row.id]}
                onGo={close}
              />
            ))}
            {events.some((row) => row.id === "league") && (
              <MenuLine
                to="/awards"
                icon={Award}
                label="Awards"
                hint="Vote, and see who won what"
                onGo={close}
              />
            )}
          </nav>
          <h2 className="nf-heading mt-6">Controls</h2>
          <DeviceSettings />
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function MenuLine({
  to,
  icon: Icon,
  label,
  hint,
  onGo,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  hint?: string;
  onGo: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onGo}
      className="flex min-h-14 items-center gap-3 border-b border-line py-3 hover:text-primary"
    >
      <Icon className="h-5 w-5 shrink-0 text-violet" strokeWidth={2} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-bold tracking-tight">{label}</span>
        {hint && <span className="block text-label text-muted-foreground">{hint}</span>}
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function CommunityMenuLine({ close }: { close: () => void }) {
  const { summary } = useCommunity();
  return summary?.enabled ? (
    <MenuLine
      to="/community"
      icon={Newspaper}
      label="What’s Happening"
      hint={summary.trades ? "Pulls, sets and trades" : "Pulls and sets"}
      onGo={close}
    />
  ) : null;
}

function AdminMenuLine({ close }: { close: () => void }) {
  const allowed = useAdminMenu();
  return allowed ? (
    <MenuLine
      to="/admin"
      icon={Settings2}
      label="Admin console"
      hint="Timing, cards, people and features"
      onGo={close}
    />
  ) : null;
}
