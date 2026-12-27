/**
 * What each card is called beside a control of its own. Its name; its set as well where another
 * card in the list has that name, since somebody can be in one as a player and in two sets; and
 * its place in the list where even that is the same twice.
 */
export function labelsOf(
  cards: readonly { id: string; name: string; set?: string | null }[],
): ReadonlyMap<string, string> {
  const inSet = cards.map((card) => {
    const twice = cards.some((other) => other !== card && other.name === card.name);
    return twice && card.set ? `${card.name}, ${card.set}` : card.name;
  });
  return new Map(
    cards.map((card, i) => {
      const label = inSet[i] ?? card.name;
      const same = inSet.filter((other) => other === label).length;
      const nth = inSet.slice(0, i + 1).filter((other) => other === label).length;
      return [card.id, same > 1 ? `${label} (${nth} of ${same})` : label];
    }),
  );
}
