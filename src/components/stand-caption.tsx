import type { pullDetail, pullNews } from "@/lib/pull-news";

const NEWS_COLOUR = {
  new: "text-mint",
  upgrade: "text-gold",
  duplicate: "text-gold",
} as const;

/** The line under a card's name once it is face up: whether it is news, and what it is. */
export function StandCaption({
  news,
  detail,
}: {
  news: ReturnType<typeof pullNews>;
  detail: ReturnType<typeof pullDetail>;
}) {
  return (
    <p className="mt-1.5 text-sm font-medium" data-testid="stand-news">
      {news && (
        <>
          <strong className={NEWS_COLOUR[news.kind]}>{news.text}</strong>
          <span aria-hidden className="mx-2 text-muted-foreground">
            /
          </span>
        </>
      )}
      <span style={{ color: detail.colour }}>{detail.text}</span>
    </p>
  );
}
