/**
 * The sections of one screen, under its title.
 *
 * `aria-pressed` buttons rather than a tablist, and that is not a shortcut: `role="tab"`
 * makes the controls invisible to getByRole("button"), which is how the e2e suite reaches
 * every selectable thing in this app.
 */
export function PageTabs<Key extends string>({
  label,
  tab,
  tabs,
  onTab,
}: {
  label: string;
  tab: Key;
  tabs: { key: Key; label: string; count?: number }[];
  onTab: (key: Key) => void;
}) {
  return (
    <div role="group" aria-label={label} className="nf-tabs">
      {tabs.map((t) => (
        <button key={t.key} type="button" aria-pressed={t.key === tab} onClick={() => onTab(t.key)}>
          {t.label}
          {/* Only when there is something waiting: a "0" reads as a score rather than
              as a count of things to answer. */}
          {!!t.count && <span className="nf-tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
