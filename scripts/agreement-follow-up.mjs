import { recordKey } from "../lib/record-identity.mjs";
// Unfinished agreements remain on a daily follow-up queue; age never changes a stage.
function stageEnteredAt(record) {
  const events = [...(record.flowEvents ?? [])].sort((a,b)=>a.date.localeCompare(b.date));
  let since=record.eventDate;
  for (let i=events.length-1;i>=0;i--) {
    if (events[i].stage!==record.stage) break;
    if (events[i].date<=since) since=events[i].date;
  }
  return since;
}
export function agreementFollowUps(records, today) {
  return records.filter(r => ['S5','S6'].includes(r.stage) && r.includeInPrimaryDashboard !== false)
    .map(r => ({recordId:recordKey(r),bargainingYear:r.bargainingYear,unionName:r.unionName,companyId:r.companyId,companyName:r.companyLegalName,stage:r.stage,
      since:stageEnteredAt(r),days:Math.max(0,Math.floor((Date.parse(today)-Date.parse(stageEnteredAt(r)))/86400000)),
      overdue:Date.parse(today)-Date.parse(stageEnteredAt(r))>=7*86400000}))
    .sort((a,b)=>b.days-a.days);
}
export function followUpQueries(company, target) {
  if (!target) return [];
  // Google after: is exclusive; include results published on the agreement day.
  const after = new Date(Date.parse(target.since)-86400000).toISOString().slice(0,10);
  const subject = `${company.name} ${target.bargainingYear ?? ''}`.trim();
  const queries = [
    `${subject} (임단협 OR 임금협상 OR 임금교섭 OR 단체협약) (가결 OR 부결 OR 인준 OR 재투표) after:${after}`,
    `${subject} (임금협약 OR 단체협약 OR 임단협) (조인식 OR 서명 OR 체결 OR 타결) after:${after}`,
    `${subject} (재교섭 OR 재협상 OR 잠정합의) after:${after}`,
  ];
  if (target.days >= 10) queries.push(
    `${company.name} ${target.unionName ?? '노동조합'} ${target.bargainingYear ?? ''} (교섭결과 OR 투표결과 OR 합의서 OR 협약서) after:${after}`,
    `${subject} (임금 OR 임단협) (찬성률 OR 조인 OR 최종합의) after:${after}`,
  );
  return queries;
}
export function prioritizeFollowUps(pending, targets, limit) {
  const remaining=new Set(pending), queues=targets.map(t=>pending.filter(e=>
    e.classification.classification.companies.some(c=>c.companyId===t.companyId) &&
    e.record.publishedAt.slice(0,10)>=t.since &&
    /가결|부결|투표|인준|조인|체결|타결|재교섭|재협상/u.test(e.record.title)));
  const picked=[];const budget=Math.ceil(limit/3);
  while(picked.length<budget && queues.some(q=>q.length)) {
    for(const q of queues) { const e=q.shift(); if(e && remaining.delete(e)) picked.push(e); if(picked.length>=budget)break; }
  }
  return [...picked,...pending.filter(e=>remaining.has(e))].slice(0,limit);
}
