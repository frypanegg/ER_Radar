// Keep each bargaining cycle separate even when a company appears in several years.
export function recordKey(record) {
  return record.id ?? `${record.companyId}:${record.bargainingYear}:${record.agreementType}`;
}
export function historicalWithUpdates(historical, current) {
  const updates = new Map((current.historicalUpdates ?? []).map(r => [recordKey(r), r]));
  return historical.records.map(r => updates.get(recordKey(r)) ?? r);
}
export function belongsToBargainingYear(article, target) {
  const text = `${article.title} ${article.articleBody ?? ''}`;
  const years = [...text.matchAll(/\b(20\d{2})\s*년(?:도)?\s*(?:임금|임단협|단체|교섭)/gu)].map(m => Number(m[1]));
  if (years.length) return years.includes(target.bargainingYear);
  return Number(article.publishedAt.slice(0, 4)) === target.bargainingYear;
}
export function followUpNotice(stage, evidenceDate, today) {
  if (!['S5','S6'].includes(stage) || !evidenceDate || (Date.parse(today)-Date.parse(evidenceDate))/86400000 < 7) return null;
  return stage==='S5' ? '잠정합의 이후 투표·교섭 결과 미확인' : '가결 이후 협약 체결 여부 미확인';
}
