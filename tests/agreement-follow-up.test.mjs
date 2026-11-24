import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {agreementFollowUps,followUpQueries,prioritizeFollowUps} from '../scripts/agreement-follow-up.mjs';
import {classifyArticle,validateConfiguration} from '../scripts/collect-news.mjs';
import {selectCandidate,applyArticleToRecord} from '../scripts/apply-daily-update.mjs';
import {extractArticleBody} from '../scripts/bargaining-evidence.mjs';
const config=JSON.parse(await readFile(new URL('../data/source-config.json',import.meta.url),'utf8'));validateConfiguration(config);
function article(title,body='',id='hanwha-ocean') {
 return classifyArticle({title,articleBody:body,publishedAt:'2026-10-29T08:27:00Z',url:'https://example.com/news',originalUrl:'https://example.com/news',sourceVerification:{status:'RESOLVED_AND_REACHABLE'},originCompanyIds:[id],collectionSources:['google-news-rss']},config,new Date('2026-11-24'),2026,id);
}
test('unfinished agreements are followed daily, including old S6, without advancing on age',()=>{
 const records=[{companyId:'a',stage:'S5',eventDate:'2026-09-10'},{companyId:'b',stage:'S6',eventDate:'2026-11-22'},{companyId:'c',stage:'S7',eventDate:'2026-09-10'}];
 const targets=agreementFollowUps(records,'2026-11-24');assert.equal(targets.length,2);assert.equal(targets[0].overdue,true);assert.equal(targets[1].overdue,false);assert.equal(records[0].stage,'S5');
 assert.ok(followUpQueries({name:'테스트'},targets[0]).every(q=>q.includes('after:2026-09-10')));
});
test('old unknown follow-up evidence gets a fair share of publisher verification',()=>{
 const entry=(id,date,title,status)=>({record:{publishedAt:date,title},classification:{classification:{companies:[{companyId:id}],statusCode:status}}});
 const recent=Array.from({length:20},()=>entry('other','2026-11-24','잠정합의','S5'));
 const a=entry('a','2026-09-16','임단협 최종 타결','U'),b=entry('b','2026-10-29','임단협 가결','U');
 const result=prioritizeFollowUps([...recent,a,b],[{companyId:'a',since:'2026-09-10'},{companyId:'b',since:'2026-10-28'}],6);
 assert.equal(result.length,6);assert.ok(result.includes(a));assert.ok(result.includes(b));assert.equal(new Set(result).size,6);
});
test('revised agreement passed is S6 and neither forecast nor strike votes establish ratification',()=>{
 assert.equal(article('SK하이닉스 임단협 수정안 가결','', 'sk-hynix').classification.statusCode,'S6');
 for(const title of ['한화오션 임단협 합의안 가결 가능성','한화오션 임단협 합의안 가결될 경우','한화오션 임단협 합의안 가결되지 않았다','한화오션 임단협 쟁의행위 찬반투표 가결']) {
  const c=article(title).classification;assert.notEqual(c.stageEvidence.topic,'agreement_ratified',title);
 }
});
test('employer body distinguishes vote approval from signed agreement, and survives apply revalidation',()=>{
 const title='한화오션 노사 임단협 최종 타결';
 const voted=article(title,'한화오션 노사는 잠정합의안을 마련했다.\n투표 결과 임단협 잠정합의안이 가결됐다.\n노사는 조인식 일정을 조율하고 있다.');
 assert.equal(voted.classification.statusCode,'S6');assert.equal(selectCandidate(voted,config).ok,true);
 const signed=article(title,'한화오션 노사는 임단협 합의안을 가결했다.\n노사는 임단협 조인식을 열었다.');
 assert.equal(signed.classification.statusCode,'S7');assert.equal(selectCandidate(signed,config).ok,true);
 const prior={stage:'S5',flowEvents:[{date:'2026-10-28',stage:'S5',sourceUrl:'https://example.com/tentative'}]};
 assert.deepEqual(applyArticleToRecord(prior,signed,'2026-10-29').flowEvents.map(e=>e.stage),['S5','S7']);
 const rival=article(title,'한화오션 노사는 교섭 중이다.\nHD현대중공업 노사는 임단협 조인식을 열었다.');
 assert.notEqual(rival.classification.statusCode,'S7');
});
test('Yonhap extraction keeps only article text',()=>{
 const body=extractArticleBody('<div class="story-news article"><p>한화오션 임단협 합의안 가결</p></div><aside>다른 회사 조인식</aside>');
 assert.match(body,/가결/);assert.doesNotMatch(body,/다른 회사/);
});
test('repeated same-stage reports do not reset the follow-up clock; a new agreement does',()=>{
 const record={companyId:'a',stage:'S5',eventDate:'2026-11-24',flowEvents:[{date:'2026-10-01',stage:'S5'},{date:'2026-10-08',stage:'S3'},{date:'2026-11-01',stage:'S5'},{date:'2026-11-24',stage:'S5'}]};
 assert.equal(agreementFollowUps([record],'2026-11-24')[0].since,'2026-11-01');
});
test('original employer scope remains available when a short body result is rechecked',()=>{
 const a=article('한화오션 원청 5개월 진통 끝 임단협 타결…노조 찬성률 50.02%', '한화오션 원청 노조는 임단협 잠정합의안 투표를 실시했다.\n투표 결과 임단협 잠정합의안이 가결됐다.');
 assert.equal(a.classification.statusCode,'S6');assert.equal(selectCandidate(a,config).ok,true);
});
test('daily report keeps unresolved older agreements visible after collection',async()=>{
 const {buildReport}=await import('../scripts/build-daily-report.mjs');
 const {text}=buildReport({todayKstDate:'2026-11-24',currentRecords:[{companyId:'a',companyLegalName:'후속확인회사',stage:'S5',eventDate:'2026-10-28'}]});
 assert.match(text,/후속확인회사: S5 · 27일 경과/);
});
test('same-day actual approval advances S5 while planned voting and older evidence do not',async()=>{
 const {recordGateReason}=await import('../scripts/apply-daily-update.mjs');
 const ranks=new Map([['S5',5],['S6',6],['S7',7]]);
 const approved=article('한화오션 임단협 잠정합의안 가결');
 const record={stage:'S5',eventDate:'2026-10-29'};
 assert.equal(recordGateReason(record,approved,ranks),null);
 assert.equal(recordGateReason({...record,sourcePublishedAt:'2026-10-29T09:00:00Z'},approved,ranks),'not_newer_than_recorded_event');
 assert.equal(recordGateReason(record,article('한화오션 잠정합의…내일 찬반투표'),ranks),'not_newer_than_recorded_event');
});
test('explicit rejection and resumed bargaining are not overwritten by an earlier vote in the body',()=>{
 const a=article('한화오션 임단협 잠정합의안 부결…재교섭', '한화오션 노사는 임금협약 합의안을 가결했다.');
 assert.equal(a.classification.statusCode,'S3');
 assert.equal(a.classification.eventType,'tentative_rejected');
});
