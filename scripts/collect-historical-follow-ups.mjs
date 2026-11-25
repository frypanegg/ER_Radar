import { belongsToBargainingYear } from '../lib/record-identity.mjs';
import { agreementFollowUps } from './agreement-follow-up.mjs';
import { resolveGoogleNewsUrl } from './resolve-google-news.mjs';

// Historical searches have their own bounded budget; never displace the current daily run.
export async function collectHistoricalFollowUps({ records, config, now, fetchNews, classify, maxResolutions = 96, resolveArticle = resolveGoogleNewsUrl }) {
  const targets = agreementFollowUps(records, now.toISOString().slice(0,10));
  const articles = [], reviews = [];
  let resolved = 0;
  for (const target of targets) {
    const company = config.companies.find(c => c.id === target.companyId);
    if (!company) continue;
    const queries = [
      `${company.name} ${target.bargainingYear} (임단협 OR 임금협약 OR 단체협약) (가결 OR 부결 OR 체결 OR 조인식) after:${target.since}`,
      `${company.name} ${target.bargainingYear} (재교섭 OR 재협상 OR 타결) after:${target.since}`,
    ];
    const review = { ...target, checkedAt: now.toISOString(), queries, candidates: 0, verified: 0, attempted: 0, errors: [] };
    const seen = new Set();
    for (const query of queries) {
      try {
        const items = await fetchNews(query, 5, now.getFullYear(), config);
        // Rotate bounded verification daily so the same first result cannot starve later evidence.
        const offset = Math.floor(now.getTime()/86400000) % Math.max(items.length,1);
        const ordered = [...items.slice(offset),...items.slice(0,offset)];
        let queryAttempts = 0;
        for (const item of ordered) {
          if (!(company.aliases??[company.name]).some(alias=>item.title.includes(alias))) continue;
          if (!/임금|임단협|단체협약|단체교섭|잠정합의|재교섭/u.test(item.title)) continue;
          if (seen.has(item.url) || !belongsToBargainingYear(item,target) || item.publishedAt.slice(0,10)<target.since) continue;
          seen.add(item.url); review.candidates++;
          if (resolved >= maxResolutions || queryAttempts >= 1) continue;
          resolved++;review.attempted++;queryAttempts++;
          const result = await resolveArticle(item.url,item.title);
          if(result.status !== 'RESOLVED_AND_REACHABLE') { review.errors.push(result.status); continue; }
          const {articleBody,...sourceVerification}=result;
          const record={...item,articleBody,originalUrl:result.originalUrl,sourceVerification,originCompanyIds:[company.id],collectionSources:['historical-follow-up']};
          if(!belongsToBargainingYear(record,target))continue;
          const article=classify(record,config,now,target.bargainingYear,company.id);
          article.followUpTarget={recordId:target.recordId,companyId:company.id,bargainingYear:target.bargainingYear};
          articles.push(article);review.verified++;
        }
      } catch(error) { review.errors.push(error.message); }
    }
    reviews.push(review);
    console.log(`[과거 후속] ${company.name} ${target.bargainingYear}: 후보 ${review.candidates}, 원문 ${review.verified}`);
  }
  return {articles,reviews,resolved};
}
