import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {classifyArticle,validateConfiguration} from '../scripts/collect-news.mjs';
const config=JSON.parse(fs.readFileSync(new URL('../data/source-config.json',import.meta.url)));validateConfiguration(config);
const classify=(text,body='')=>classifyArticle({title:`한화오션 노사 ${text}`,articleBody:body,publishedAt:'2026-11-30T00:00:00Z',originalUrl:'https://example.com/article',url:'https://example.com/article',originCompanyIds:['hanwha-ocean'],collectionSources:['google'],sourceVerification:{status:'RESOLVED_AND_REACHABLE'}},config,new Date('2026-12-01'),2026,'hanwha-ocean').classification;
test('voting commencement, completion and scheduling never establish approval',()=>{
 for(const text of ['잠정합의...찬반투표 돌입','잠정합의안 찬반투표 진행 중','잠정합의안 찬반투표 종료','잠정합의...내일 찬반투표','잠정합의안 인준이 지연'])assert.equal(classify(text).statusCode,'S5',text);
 for(const text of ['잠정합의안 찬반투표 가결','임단협 합의안 가결...내일 조인식'])assert.equal(classify(text).statusCode,'S6',text);
});
test('actual signatures establish conclusion without a ceremony or effective date',()=>{
 for(const text of ['단체협약에 노사 양측이 서명했다','단체협약에 쌍방이 날인했다','임금협약 체결...내년 1월 발효','단체협약에 양측이 서명 완료, 다음 달 발효 예정'])assert.equal(classify(text).statusCode,'S7',text);
});
test('negative and planned signatures are not completed agreements',()=>{
 for(const text of ['단체협약 서명 예정','단체협약에 서명하지 않았다','단체협약 체결 거부','단체협약에 서명하기로 했다']){
  const c=classify(text);assert.ok(c.statusCode!=='S7'||c.retainMainState,`${text}: ${c.statusCode}`);
 }
 const delayed=classify('협약 서명이 지연');assert.equal(delayed.retainMainState,true);
});
test('reviewed stage definition beats an older DB approval but not genuinely later evidence',async()=>{
 const {decideFactSource,mergeFactHistory}=await import('../lib/fact-reconciliation.mjs');
 const seed={stage:'S5',eventDate:'2026-08-05',stageDefinitionReview:{version:2,previousStage:'S6',sourceEventDate:'2026-08-05'},flowEvents:[{date:'2026-08-05',stage:'S5',sourceUrl:'https://example.com/vote'}]};
 const fact={stage:'S6',eventDate:'2026-08-05',flowEvents:[{date:'2026-08-05',stage:'S6',sourceUrl:'https://example.com/vote'}]};
 assert.equal(decideFactSource({seed,fact}).use,'seed');assert.equal(mergeFactHistory({seed,fact})[0].stage,'S5');
 assert.equal(decideFactSource({seed,fact:{...fact,eventDate:'2026-08-06'}}).use,'db');
});
test('approval denial, forecasts and one-sided signatures cannot advance the stage',()=>{
 for(const text of ['잠정합의안 가결되지 않았다','잠정합의안 가결 가능성','잠정합의안 통과 여부 미확인','잠정합의안 인준 완료되지 않았다','잠정합의안 통과 필요']){
  const c=classify(text);assert.ok(c.statusCode!=='S6'||c.retainMainState,text);
 }
 const oneSided=classify('단체협약에 노조만 서명했다');assert.ok(oneSided.statusCode!=='S7'||oneSided.retainMainState);
 const effectiveLater=classify('단체협약 체결...내년 1월 발효');assert.equal(effectiveLater.retainMainState,false);
});
