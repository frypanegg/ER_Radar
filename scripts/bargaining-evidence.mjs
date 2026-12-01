// Extract employer-bound evidence before assigning a bargaining stage.
// A delay describes its grammatical topic; it is never a stage on its own.
const DELAY = /지지부진|더디|지연|난항|장기화|답보|평행선/u;
const TOPICS = [
  { topic: 'ratification', stage: 'tentative_agreement', status: 'S5', re: /(?:잠정\s*합의안?\s*)?(?:인준|찬반\s*투표|조합원\s*투표)(?:\s*(?:절차|진행))?/gu },
  { topic: 'signature', stage: 'tentative_agreement', status: 'S5', re: /(?:협약\s*)?(?:조인식|서명|체결)(?:\s*(?:절차|진행))?/gu },
  { topic: 'representation', stage: 'preparation', status: 'S2', re: /교섭\s*창구\s*단일화|교섭\s*대표(?:노조)?\s*(?:선정|확정|결정)/gu },
  { topic: 'demand_preparation', stage: 'preparation', status: 'S1', re: /(?:교섭\s*)?(?:요구안|요구사항|제시안)\s*(?:작성|준비|수렴|마련|확정|제시|제출|전달)/gu },
  { topic: 'bargaining_opening', stage: 'preparation', status: 'S1', re: /(?:본교섭|교섭|협상)\s*(?:개시|시작)|상견례/gu },
  { topic: 'agreement_formation', stage: 'bargaining', status: 'S3', re: /잠정\s*합의(?:안)?\s*(?:도출|마련|성립)/gu },
  { topic: 'ongoing_bargaining', stage: 'bargaining', status: 'S3', re: /본교섭|실무교섭|임금\s*협상|단체\s*교섭|교섭|협상/gu },
];

export function delayedTopic(text) {
  const delayed = [];
  for (const rule of TOPICS) {
    for (const match of text.matchAll(rule.re)) {
      const after = text.slice(match.index + match[0].length);
      // Only case particles/adverbs can connect this topic to the delay.
      // Thus "교섭 요구안 제시가 지지부진" binds to "요구안 제시", not "교섭".
      const predicate = after.match(/^(?:은|는|이|가|도|의|에|에서)?\s*(?:(?:계속|여전히|좀처럼|아직|다소)\s*)?(지지부진|더디|지연|난항|장기화|답보|평행선)/u);
      if (predicate && !/^(?:하지?\s*않|이?\s*아니|될\s*(?:경우|전망)|할\s*경우)/u.test(after.slice(predicate[0].length))) delayed.push({ ...rule, index: match.index, text: match[0] + predicate[0] });
    }
  }
  if (delayed.length !== 1) return null;
  const { re, ...fact } = delayed[0];
  const remainder = text.replace(fact.text, "");
  // A completed later event supersedes a description of an earlier delay.
  if (/지난해|작년|당시/u.test(text) ||
      /(?:본교섭|교섭|협상).{0,8}(?:개시|시작|결렬|재개)|조정\s*신청|잠정\s*합의(?:안)?.{0,5}(?:도출|마련|가결)|협약.{0,5}(?:서명|체결)/u.test(remainder)) return null;
  return fact;
}

// Require a completed predicate attached to the agreement, not a strike vote or forecast.
export function agreementOutcome(text) {
  if (/지난해|작년|당시|앞서|당초|지난\s*\d+\s*(?:년|월)/u.test(text)) return null;
  const clauses=text.split(/[…;]|\.{2,}/u);
  let ratified = null;
  let tentativeSignature = null;
  for (const clause of clauses) {
    const agreement=/(?:임단협|임금\s*[·ㆍ및]*\s*단체협약|임금\s*협약|임금\s*협상|단체\s*협약|단체\s*교섭|잠정\s*합의안|수정\s*(?:잠정\s*)?합의안|재합의안)/u.test(clause);
    if (!agreement) continue;
    const signing=/(?:조인식.{0,45}(?:개최했|열었|가졌|진행했)|(?:임단협|임금\s*협상|단체\s*협약)\s*조인식\s*$|(?:협약|합의서|합의안|약정서).{0,35}(?:서명|날인|체결)(?:했|했다|하였다|을 마쳤|을 완료| 완료))/u.test(clause);
    if (signing && /잠정\s*(?:합의|협약)(?:안|서|\(안\))?(?:에|을|를)?\s*(?:노사\s*)?(?:서명|체결)|가서명/u.test(clause)) tentativeSignature = {topic:'tentative_signature',stage:'tentative_agreement',status:'S5',text:clause};
    if (signing && !/잠정\s*(?:합의|협약)(?:안|서|\(안\))?(?:에|을|를)?\s*(?:노사\s*)?(?:서명|체결)|가서명/u.test(clause) && !/(?:노조만|사측만|회사만|일방|단독).{0,25}(?:서명|날인)/u.test(clause) && !/예정|계획|전망|조율|하기로|못했|않았|거부|불발/u.test(clause)) return {topic:'agreement_signing',stage:'final_agreement',status:'S7',text:clause};
    const vote=/(?:합의안|협약|단체교섭|임단협|수정안|재합의안).{0,65}(?:가결|통과|인준\s*완료)/u.exec(clause);
    if (vote && !/파업|쟁의|노조\s*분리|상급단체|가입|부결/u.test(vote[0]) &&
        !/(?:가결|통과|승인|인준\s*완료).{0,10}(?:예정|전망|예상|추진|위한|촉구|필요|목표|가능|기대|여부|될|되면|된다면|하면|못|않|아니|불발|실패)|가결\s*시/u.test(clause)) {
      ratified ??= {topic:'agreement_ratified',stage:'tentative_agreement',status:'S6',text:clause};
    }
  }
  return ratified ?? tentativeSignature;
}

const compact = (value) => value.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
const mentions = (text, company) => employerAliases(company).some((alias) => compact(text).includes(compact(alias)));

export function employerBodyEvidence(body, company, companies) {
  if (!body || !company) return null;
  // Resolve only explicit employer subjects and their immediately following
  // anaphoric sentences. Another employer or a historical paragraph ends scope.
  const sentences = body.split(/\n+|(?<=[다요])\.\s*/u).map((s) => s.trim()).filter(Boolean);
  let active = false;
  let scopeContext = "";
  const owned = [];
  for (const rawSentence of sentences) {
    const scoped = employerHeadline(rawSentence, company, companies);
    // A foreign subject terminates anaphora even when it is not tracked.
    if (scoped.multipleEmployers && !scoped.text) { active = false; continue; }
    const sentence = scoped.text;
    if (subjectMentions(rawSentence, companies).some(m => m.id !== company.id) && !mentions(sentence, company)) { active = false; continue; }
    const named = companies.filter((c) => mentions(sentence, c));
    const target = mentions(sentence, company);
    const foreign = named.some((c) => c.id !== company.id);
    if (foreign || /지난해|작년|당시/u.test(sentence)) { active = false; continue; }
    if (target) { active = true; scopeContext = sentence; }
    else if (!/^(?:노사|노조|회사\s*측|사측|다만\s*노사|투표\s*결과|이\s*합의안|잠정합의안|합의안|\d{1,2}일\s*교섭|협상)/u.test(sentence)) active = false;
    if (active) {
      if (/^(?:노사|노조|다만\s*노사)/u.test(sentence)) scopeContext += ` ${sentence}`;
      owned.push({ sentence, scopeContext });
    }
  }
  // A completed employer-owned result supersedes general descriptions of negotiations.
  const outcomes = owned.flatMap(({sentence, scopeContext}) => {
    const outcome=agreementOutcome(sentence);
    return outcome ? [{...outcome,text:sentence,scopeContext,basis:'publisher_body_subject_predicate'}] : [];
  });
  const completed = outcomes.find(o=>o.status==='S7') ?? outcomes[0];
  if (completed) return completed;
  // Prefer an explicit current activity over commentary such as "지지부진".
  for (const { sentence, scopeContext } of owned) {
    const delay = delayedTopic(sentence);
    if (delay) return { ...delay, text: sentence, scopeContext, basis: 'publisher_body_subject_predicate' };
    if (/(?:본교섭|실무교섭|교섭|협상).{0,35}(?:진행하|진행\s*중|이어가|들어갔|매일\s*(?:실시|진행)|계속하고)/u.test(sentence) &&
        !/(?:예정|전망|검토|가능성)/u.test(sentence)) {
      return { text: sentence, scopeContext, topic: 'ongoing_bargaining', stage: 'bargaining', status: 'S3', basis: 'publisher_body_subject_predicate' };
    }
  }
  return null;
}

export function needsBodyEvidence(text) {
  return (DELAY.test(text) && !delayedTopic(text)) || /농성|파업|쟁의|갈등|교섭.*남/u.test(text);
}

// Read only identified article containers or Article JSON-LD, not navigation,
// related stories or comments. The full text remains transient, never published.
export function extractArticleBody(html) {
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const visit = (value) => {
        if (!value || typeof value !== 'object') return null;
        if (typeof value.articleBody === 'string') return value.articleBody;
        for (const child of Object.values(value)) {
          const result = visit(child);
          if (result) return result;
        }
        return null;
      };
      const body = visit(JSON.parse(match[1]));
      if (body) return body.slice(0, 60000);
    } catch { /* Fall back to a known article container. */ }
  }
  const opening = /<(div)\b[^>]*\bclass=["']story-news article["'][^>]*>/i.exec(html) ?? /<(div)\b[^>]*\bid=["']view-text["'][^>]*>/i.exec(html) ?? /<(div|section|article)\b[^>]*\b(?:id|class)=["'](?:article-view-content-div|articleBodyContents|articleBody|newsct_article|dic_area|news-contents)["'][^>]*>/i.exec(html);
  if (!opening) return '';
  const start = opening.index + opening[0].length;
  const tags = new RegExp(`<\\/?${opening[1]}\\b[^>]*>`, 'gi');
  tags.lastIndex = start;
  let depth = 1, end = start;
  for (let match; (match = tags.exec(html));) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) { end = match.index; break; }
  }
  return html.slice(start, end)
    .replace(/<(script|style|figure|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(?:p|div)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .slice(0, 60000).trim();
}

export function employerAliases(company) {
  return [...new Set(company.aliases.flatMap((alias) =>
    alias.endsWith('중공업') ? [alias, alias.replace(/중공업$/u, '重')] : [alias],
  ))];
}

function subjectMentions(title, companies) {
  const found = [];
  for (const entry of companies) {
    for (const alias of employerAliases(entry)) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped.replace(/\s+/g, '\\s*'), 'giu');
      for (const match of title.matchAll(pattern)) {
        const after = title.slice(match.index + match[0].length);
        if (!/^(?:$|[\s\p{P}\p{S}]|[은는이가도와과만](?:$|[\s\p{P}\p{S}])|노사|노조|임단협)/u.test(after)) continue;
        found.push({ id: entry.id, start: match.index, end: match.index + match[0].length });
      }
    }
  }
  // Also recognize newspaper abbreviations for employers outside our registry.
  // They define a subject boundary but are never assigned a tracked employer ID.
  for (const match of title.matchAll(/[A-Z\p{Script=Hangul}]{1,12}重/gu)) {
    found.push({ id: `untracked:${match[0]}`, start: match.index, end: match.index + match[0].length });
  }
  // Untracked company acronyms and explicit company-name suffixes also delimit
  // subjects. Do not require every comparison employer to be a dashboard entry.
  for (const match of title.matchAll(/(?:^|[\s,·…;]|반면\s*)([A-Z][A-Za-z0-9+&-]{1,20}|[가-힣A-Z]{2,20}(?:중공업|텔레콤|전자|자동차|유플러스))(?=은|는|이|가|\s|[,·…;]|$)/gu)) {
    const name = match[1];
    const start = match.index + match[0].lastIndexOf(name);
    found.push({ id: `untracked:${name}`, start, end: start + name.length });
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end || Number(a.id.startsWith('untracked:')) - Number(b.id.startsWith('untracked:')));
  const mentions = [];
  for (const match of found) {
    if (!mentions.length || match.start >= mentions.at(-1).end) mentions.push(match);
  }
  return mentions;
}

export function employerHeadline(title, company, companies) {
  if (!company) return { text: title, multipleEmployers: false };
  const mentions = subjectMentions(title, companies);
  const multipleEmployers = new Set(mentions.map((m) => m.id)).size > 1;
  if (!multipleEmployers) return { text: title, multipleEmployers: false };
  const parts = mentions.flatMap((mention, index) => mention.id === company.id
    ? [title.slice(mention.start, mentions[index + 1]?.start ?? title.length)
        .replace(/[\s·ㆍ,;…]+$/gu, '').replace(/\.{2,}$/u, '')]
    : []);
  return { text: parts.join(' … '), multipleEmployers };
}

// A vote mention is not evidence that voting has begun. Keep the completed
// agreement separate from its next, planned event (including verbless headlines).
export function ratificationEvent(text) {
  if (/(?:파업|쟁의행위).{0,8}(?:찬반)?투표/u.test(text)) return null;
  const vote = /(?:찬반\s*투표|조합원\s*(?:총)?투표|인준)/u.exec(text);
  if (!vote || !/잠정\s*합의|임단협|임금협약/u.test(text)) return null;
  const tail = text.slice(vote.index);
  const future = /예정|앞두|남겨|계획|실시하기로|진행하기로/u.test(tail) ||
    /(?:내일|모레|오는\s*\d+일|내달|다음\s*달|이달\s*말)[^.…·,;]*$/u.test(text.slice(0, vote.index));
  if (!future && /(?:가결|통과|인준\s*완료|투표.{0,12}(?:돌입|시작|진행\s*중|실시했다|실시 중|종료|마쳤|완료))/u.test(tail)) {
    return { planned: false, ratified: /가결|통과|인준\s*완료/u.test(tail) };
  }
  return { planned: true, ratified: false };
}

// Compare the reopening clause with publication time, never collection time:
// an old announcement must not become a completed event merely as days pass.
export function plannedBargainingResumption(text, publishedAt) {
  const clause = text.split(/[…;]|\.{2,}/u).find(part => /(?:교섭|협상)\s*재개/u.test(part));
  if (!clause) return false;
  if (/(?:교섭|협상)\s*재개.{0,12}(?:예정|계획|하기로|키로)/u.test(clause)) return true;
  if (/(?:교섭|협상)\s*재개(?:했다|했|한\s*뒤|에\s*돌입)/u.test(clause)) return false;
  const prefix = clause.split(/(?:교섭|협상)\s*재개/u)[0];
  if (/내일|모레|오는\s*\d|다음\s*달|내달/u.test(prefix)) return true;
  const date = /(?:(\d{1,2})월\s*)?(\d{1,2})일\s*$/u.exec(prefix);
  if (!date || !Number.isFinite(Date.parse(publishedAt))) return false;
  const published = new Date(Date.parse(publishedAt) + 9 * 60 * 60 * 1000);
  const month = date[1] ? Number(date[1]) : published.getUTCMonth() + 1;
  const day = Number(date[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  return month * 100 + day > (published.getUTCMonth() + 1) * 100 + published.getUTCDate();
}

// Rejection invalidates the tentative agreement immediately. Returning to the
// bargaining phase does not assert that a new bargaining meeting has occurred.
export function confirmedAgreementRejection(text) {
  if (/지난해|작년|과거|당시/u.test(text)) return false;
  return /(?:잠정\s*합의안?|임단협|협약안|합의안).{0,24}부결/u.test(text) &&
    !/부결.{0,12}(?:가능성|우려|전망|예상|될\s*경우|된다면|되면|시(?:\s|[,·…]|$)|아니|않)/u.test(text);
}
