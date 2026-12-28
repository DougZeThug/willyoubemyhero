import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { KeyRound, UserRoundPlus } from "lucide-react";
import { CollectorSignup } from "@/components/collector-signup";
import { StaysOnPhone } from "@/components/stays-on-phone";
import { useAuthUser } from "@/hooks/use-account";
import { useWasMember } from "@/hooks/use-was-member";
import { throughDoor } from "@/lib/way-out";
import { cn } from "@/lib/utils";

/**
 * The two ways to put a name to your cards, side by side.
 *
 * Friends outnumber the people on the roster, and every screen that needed a name used to
 * answer with the roster: a wall of strangers and a code field, with the friend's way in
 * underneath. So the choice comes first and both halves of it are the same size.
 *
 * Three people stand here and each is shown only what works for them. Somebody new gets the
 * choice. Somebody signed in with no name yet has made it, and gets the name box: another
 * "create an account" would send them round to where they already are. A phone that has been
 * signed in before is never offered a new account up here, because naming a second
 * collection is how somebody loses sight of their first.
 */
export function FrontDoor({
  title,
  children,
  asking,
  next,
  onNamed,
  as: Heading = "h2",
  className,
}: {
  title: string;
  /** One line on what a name gets you on this screen. */
  children?: ReactNode;
  /** Whose card they asked for on the way here. Said in place of the title and the line under it. */
  asking?: string;
  /** Where they were headed, so they land there with a name rather than in the vault. */
  next?: string;
  /** After the name box, for a screen that has nothing of its own to show a new collector. */
  onNamed?: () => void;
  as?: "h1" | "h2";
  className?: string;
}) {
  const { user } = useAuthUser();
  const wasMember = useWasMember();

  const heading = asking ? `You're asking for ${asking}` : title;

  if (user) {
    return (
      <section aria-label={heading} className={cn("nf-front", className)}>
        {asking && <Heading className="nf-heading text-section">{heading}</Heading>}
        <CollectorSignup next={next} onNamed={onNamed} className={asking ? "mt-3" : undefined} />
      </section>
    );
  }

  const code = (
    <Link to="/claim" search={{ with: "code", next }} state={throughDoor} className="nf-door">
      <KeyRound aria-hidden />
      <b>I have a player code</b>
      <small>Use the code your commissioner gave you.</small>
    </Link>
  );

  if (wasMember) {
    return (
      <section
        aria-label={asking ? heading : "Get your cards back"}
        className={cn("nf-front", className)}
      >
        <Heading className="nf-heading text-section">
          {asking ? heading : "Get your cards back"}
        </Heading>
        <p className="mt-1 text-muted-foreground">
          This phone has been signed in before. Your cards are under your name, not on the phone.
          {asking && " Sign in, and the offer opens with this card in it."}
        </p>
        <StaysOnPhone className="mt-3" />
        <div className="nf-doors">
          {code}
          <Link to="/auth" search={{ next }} state={throughDoor} className="nf-door">
            <UserRoundPlus aria-hidden />
            <b>Sign in</b>
            <small>You collect with an account.</small>
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section aria-label={heading} className={cn("nf-front", className)}>
      <Heading className="nf-heading text-section">{heading}</Heading>
      {asking ? (
        <p className="mt-1 text-muted-foreground">
          An offer needs a name on it, so the other collector knows who is asking. Pick one, and you
          come back to an offer for this card. Nothing is sent until you send it.
        </p>
      ) : (
        children && <p className="mt-1 text-muted-foreground">{children}</p>
      )}
      <StaysOnPhone className="mt-3" />
      <div className="nf-doors">
        <Link to="/auth" search={{ mode: "signup", next }} state={throughDoor} className="nf-door">
          <UserRoundPlus aria-hidden />
          <b>Collect as a friend</b>
          <small>Save your cards and trade with friends.</small>
        </Link>
        {code}
      </div>
      <p className="mt-1 text-center text-muted-foreground">
        Already collecting?{" "}
        <Link to="/auth" search={{ next }} state={throughDoor} className="nf-textlink">
          Sign in
        </Link>
      </p>
    </section>
  );
}
