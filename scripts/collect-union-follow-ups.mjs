import { createHash } from 'node:crypto';
const clean = html => html.replace(/<[^>]+>/g,' ').replace(/&colon;/g,':').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
export function parseUnionNotice(html, format = 'mobis') {
  if (format === 'gm') return {
    title:clean(html.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1]??''),
    date:html.match(/<em>(\d{4}-\d{2}-\d{2} [\d:]+)<\/em>/)?.[1]??'',
    body:clean(html.match(/<span id="writeContents">([\s\S]*?)<\/span>/i)?.[1]??'')
  };
  const title=clean(html.match(/<thead>[\s\S]*?<th[^>]*>([\s\S]*?)<\/th>/i)?.[1]??'');
  const date=clean(html.match(/<time>([\s\S]*?)<\/time>/i)?.[1]??'');
  const body=clean((html.match(/<tbody>([\s\S]*?)<\/tbody>/i)?.[1]??'').replace(/<ul\b[\s\S]*?<\/ul>/gi,''));
  return {title,date,body};
}
export async function collectUnionFollowUps({config,now,classify}) {
  const articles=[], reviews=[];
  for(const source of config.officialFollowUpSources??[]) {
    const review={companyId:source.companyId,url:source.listUrl,checkedAt:now.toISOString(),visited:0,errors:[]};
    try {
      const response=await fetch(source.listUrl,{headers:{"User-Agent":"ER-Radar/1.0 (+https://er-radar.er-radar.workers.dev/)"},signal:AbortSignal.timeout(12000)});
      if(!response.ok)throw new Error(`HTTP ${response.status}`);
      const decode = async res => new TextDecoder(source.encoding ?? 'utf-8').decode(await res.arrayBuffer());
      const html=await decode(response);
      const linkPattern = source.format === 'gm' ? /href=["']([^"']*board\.php\?[^"']*wr_id=\d+[^"']*)["']/g : /href=["']([^"']*view\.php\?[^"']*uniq=\d+[^"']*)["']/g;
      const urls=[...new Set([...html.matchAll(linkPattern)].map(m=>new URL(m[1].replace(/&amp;/g,'&'),source.listUrl).href))].slice(0,10);
      if (!urls.length) throw new Error('공개 게시물 링크를 찾지 못함');
      for(const url of urls){
        const res=await fetch(url,{headers:{"User-Agent":"ER-Radar/1.0 (+https://er-radar.er-radar.workers.dev/)"},signal:AbortSignal.timeout(12000)});if(!res.ok)continue;
        const notice=parseUnionNotice(await decode(res),source.format);review.visited++;
        if(!notice.date||!/(?:가결|부결|재교섭|조인|체결)/u.test(notice.body))continue;
        const year=Number(notice.date.slice(0,4));
        const record={title:`${source.employerName} 노조 ${source.format === 'gm' ? notice.title : notice.body}`,publishedAt:new Date(notice.date.replace(' ','T')+'+09:00').toISOString(),url,originalUrl:url,media:source.name,articleBody:`${source.employerName} 노조 ${notice.body}`,originCompanyIds:[source.companyId],collectionSources:['official-union-board'],sourceVerification:{status:'RESOLVED_AND_REACHABLE',method:'registered-official-union-board',verifiedAt:now.toISOString(),httpStatus:200,originalUrl:url}};
        const article=classify(record,config,now,year,source.companyId);
        article.id='official_'+createHash('sha256').update(url).digest('hex').slice(0,16);
        article.officialSource={name:source.name,originalTitle:notice.title,unionName:source.unionName};
        articles.push(article);
      }
    } catch(error){review.errors.push(error.message);}
    reviews.push(review);
  }
  return {articles,reviews};
}
