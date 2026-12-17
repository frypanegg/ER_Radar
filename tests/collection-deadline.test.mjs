import test from 'node:test';
import assert from 'node:assert/strict';
import {expectedCollectionDate,evaluateFreshness,kstDate} from '../scripts/check-collection-freshness.mjs';
function check(time,heartbeat,liveHtml=null) {
 const now=new Date(time);
 return evaluateFreshness({heartbeat,todayKstDate:kstDate(now),expectedKstDate:expectedCollectionDate(now),liveHtml});
}
test('delayed watchdog after midnight does not demand a collection before its deadline',()=>{
 const heartbeat={lastRunKstDate:'2026-12-16',lastRunOutcome:'success',lastCloudflareLaunchKstDate:'2026-12-15'};
 assert.equal(check('2026-12-16T15:28:01Z',heartbeat).fresh,true);
 assert.equal(check('2026-12-16T22:19:59Z',heartbeat).fresh,true);
 assert.deepEqual(check('2026-12-16T22:20:00Z',heartbeat).issueKinds,['collection']);
});
test('before deadline older missing collections, failed runs and missing deployment still alert',()=>{
 const time='2026-12-16T15:28:01Z';
 assert.equal(check(time,{lastRunKstDate:'2026-12-15',lastRunOutcome:'success'}).fresh,false);
 assert.equal(check(time,{lastRunKstDate:'2026-12-16',lastRunOutcome:'failure'}).fresh,false);
 assert.deepEqual(check(time,{lastRunKstDate:'2026-12-16',lastRunOutcome:'success'},'<html>2026-12-15</html>').issueKinds,['deployment']);
 assert.deepEqual(check(time,{lastRunKstDate:'2026-12-16',lastRunOutcome:'success',lastCloudflareLaunchKstDate:'2026-12-13'}).issueKinds,['launcher']);
});
test('deadline handles month and year boundaries and already completed early runs',()=>{
 assert.equal(expectedCollectionDate(new Date('2026-12-31T15:00:00Z')),'2026-12-31');
 assert.equal(expectedCollectionDate(new Date('2026-11-30T21:20:00Z')),'2026-11-30');
 assert.equal(check('2026-12-16T15:28:01Z',{lastRunKstDate:'2026-12-17',lastRunOutcome:'success'}).fresh,true);
});
test('dashboard uses the same deadline and never hides a verification failure',async()=>{
 const {describeCollectionLag}=await import('../lib/collection-freshness.mjs');
 const input={heartbeat:{lastRunKstDate:'2026-12-16',lastRunOutcome:'success'},todayKstDate:'2026-12-17',expectedKstDate:'2026-12-16'};
 assert.equal(describeCollectionLag(input).tone,'fresh');
 assert.match(describeCollectionLag(input).text,/다음 수집 예정/);
 assert.equal(describeCollectionLag({...input,expectedKstDate:'2026-12-17'}).tone,'warn');
 assert.match(describeCollectionLag({...input,heartbeat:{...input.heartbeat,lastRunOutcome:'failure',collectOutcome:'success',verifyOutcome:'failure'}}).text,/검증에 막혀/);
});
