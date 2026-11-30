// Recheck cached agreement classifications without claiming a new collection run.
import fs from 'node:fs/promises';
import {classifyArticle,validateConfiguration} from './collect-news.mjs';
const path=new URL('../public/data/news-candidates.json',import.meta.url);
const config=JSON.parse(await fs.readFile(new URL('../data/source-config.json',import.meta.url)));validateConfiguration(config);
const batch=JSON.parse(await fs.readFile(path));let changed=0;
for(let i=0;i<batch.articles.length;i++){
 const a=batch.articles[i],c=a.classification;
 if(!['S5','S6','S7'].includes(c.statusCode))continue;
 const id=c.stageEvidence?.companyId;if(!id)continue;
 const body=c.stageEvidence?.basis==='publisher_body_subject_predicate' ? `${config.companies.find(x=>x.id===id)?.name??''} ${c.stageEvidence.scopeContext??''}\n${c.stageEvidence.text}` : '';
 const next=classifyArticle({...a,articleBody:[c.unitEvidence,body].filter(Boolean).join('\n'),originCompanyIds:[id],collectionSources:c.collectionSources??[]},config,new Date(a.publishedAt),a.followUpTarget?.bargainingYear??batch.batch.targetYear,id);
 if(next.classification.statusCode!==c.statusCode){changed++;console.log(c.statusCode,"→",next.classification.statusCode,a.title);}
 batch.articles[i]={...a,...next};
}
const s=batch.batch.stats;s.statusAggregationCandidates=batch.articles.filter(a=>a.classification.eligibleForStatusAggregation).length;s.primaryDashboardCandidates=batch.articles.filter(a=>a.classification.includeInPrimaryDashboard).length;s.excludedAuditCandidates=batch.articles.length-s.primaryDashboardCandidates;
for(const k of ['scopeCounts','companyScopeCounts'])for(const key of Object.keys(s[k]??{}))s[k][key]=0;
for(const a of batch.articles){s.scopeCounts[a.classification.scopeClassification]++;for(const c of a.classification.companies)s.companyScopeCounts[c.scopeClassification]++;}
s.excludedCompanyMatches=Object.entries(s.companyScopeCounts).filter(([k])=>k!=='PRIMARY_DIRECT_UNION').reduce((n,[,v])=>n+v,0);
for(const c of batch.companyCoverage??[]){const matches=batch.articles.filter(a=>a.classification.includeInPrimaryDashboard&&a.classification.companies.some(x=>x.companyId===c.companyId&&x.includeInPrimaryDashboard));c.candidateCount=matches.length;c.needsReviewCount=matches.filter(a=>a.classification.needsReview).length;c.latestPublishedAt=matches[0]?.publishedAt??null;}
batch.classificationReviewedAt=new Date().toISOString();batch.stageDefinitionVersion=2;
await fs.writeFile(path,JSON.stringify(batch,null,2)+'\n');console.log(`Cached agreement stages corrected: ${changed}`);
