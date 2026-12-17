// Main launch 06:20 KST + 60 minutes for queueing and the 30-minute job budget.
// Before 07:20, yesterday is the most recent collection whose deadline has passed.
export function expectedCollectionDate(now) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  if (kst.getUTCHours() * 60 + kst.getUTCMinutes() < 7 * 60 + 20) {
    kst.setUTCDate(kst.getUTCDate() - 1);
  }
  return kst.toISOString().slice(0, 10);
}

