export function fillReadbackExperience(cards, hidden = new Set()) {
  return cards.find(card => card.key === 'browser.form.verify-value' && !hidden.has(card.id)) ?? null;
}
