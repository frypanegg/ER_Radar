#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RESOLUTION_STATUS,
  resolveGoogleNewsUrl,
} from "./resolve-google-news.mjs";

import { agreementOutcome, confirmedAgreementRejection, ratificationEvent, plannedBargainingResumption, delayedTopic, employerBodyEvidence, needsBodyEvidence, employerAliases, employerHeadline } from "./bargaining-evidence.mjs";
import { verifyPublisherPage } from "./resolve-google-news.mjs";

import { agreementFollowUps, followUpQueries, prioritizeFollowUps } from "./agreement-follow-up.mjs";
import { historicalWithUpdates } from "../lib/record-identity.mjs";
import { collectHistoricalFollowUps } from "./collect-historical-follow-ups.mjs";
import { collectUnionFollowUps } from "./collect-union-follow-ups.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIRECTORY = dirname(SCRIPT_PATH);
const PROJECT_ROOT = resolve(SCRIPT_DIRECTORY, "..");
const DEFAULT_CONFIG_PATH = resolve(PROJECT_ROOT, "data/source-config.json");
const DEFAULT_OUTPUT_PATH = resolve(
  PROJECT_ROOT,
  "public/data/news-candidates.json",
);
const USER_AGENT =
  "KoreaCollectiveBargainingDashboard/1.0 (+daily metadata collection)";
const DAY_IN_MILLISECONDS = 86_400_000;
const LOCK_STALE_AFTER_MILLISECONDS = 2 * 60 * 60 * 1_000;

const KNOWN_MEDIA_BY_HOST = [
  ["yna.co.kr", "연합뉴스"],
  ["newsis.com", "뉴시스"],
  ["news1.kr", "뉴스1"],
  ["labortoday.co.kr", "매일노동뉴스"],
  ["laborplus.co.kr", "참여와혁신"],
  ["worklaw.co.kr", "월간노동법률"],
  ["mk.co.kr", "매일경제"],
  ["hankyung.com", "한국경제"],
  ["sedaily.com", "서울경제"],
  ["edaily.co.kr", "이데일리"],
  ["fnnews.com", "파이낸셜뉴스"],
  ["mt.co.kr", "머니투데이"],
  ["etnews.com", "전자신문"],
  ["heraldcorp.com", "헤럴드경제"],
  ["chosun.com", "조선일보"],
  ["joongang.co.kr", "중앙일보"],
  ["donga.com", "동아일보"],
  ["hani.co.kr", "한겨레"],
  ["khan.co.kr", "경향신문"],
  ["kbs.co.kr", "KBS"],
  ["imbc.com", "MBC"],
  ["mbc.co.kr", "MBC"],
  ["sbs.co.kr", "SBS"],
  ["nocutnews.co.kr", "노컷뉴스"],
];

const NAVER_MEDIA_BY_OID = {
  "001": "연합뉴스",
  "003": "뉴시스",
  "008": "머니투데이",
  "009": "매일경제",
  "011": "서울경제",
  "014": "파이낸셜뉴스",
  "015": "한국경제",
  "016": "헤럴드경제",
  "018": "이데일리",
  "020": "동아일보",
  "022": "세계일보",
  "023": "조선일보",
  "025": "중앙일보",
  "028": "한겨레",
  "032": "경향신문",
  "055": "SBS",
  "056": "KBS",
  "214": "MBC",
  "421": "뉴스1",
};

const HELP_TEXT = `
한국 대기업 임금·단체협상 뉴스 일일 수집기

사용법:
  node scripts/collect-news.mjs [옵션]

옵션:
  --source <auto|naver|google>  수집원 선택 (기본값: auto)
  --year <YYYY>                대상 협상 연도 (기본값: 현재 KST 연도)
  --max-per-query <N>          쿼리별 최대 기사 수
  --no-resolve                 Google 링크의 원문 URL 되돌리기 생략
  --max-resolve <N>            원문 URL 되돌리기 최대 건수 (기본값: 60)
  --config <path>              소스 설정 JSON 경로
  --output <path>              결과 JSON 경로
  --force                      같은 KST 날짜의 배치를 강제 재실행
  --dry-run                    파일을 쓰지 않고 결과 JSON을 표준 출력
  --verbose                    쿼리별 진행 로그 출력
  --help                       도움말 출력

auto 모드는 NAVER_API_HUB_CLIENT_ID/NAVER_API_HUB_CLIENT_SECRET(또는 NAVER_* 별칭)이
모두 있으면 NAVER API HUB 뉴스 검색 API를 우선 사용하고, 없거나 요청이 실패하면
Google News RSS를 사용합니다. 운영 배치는 Asia/Seoul 06:30, 하루 한 번입니다.
`.trim();

function parseArguments(argv) {
  const options = {
    source: "auto",
    configPath: DEFAULT_CONFIG_PATH,
    outputPath: DEFAULT_OUTPUT_PATH,
    year: null,
    maxPerQuery: null,
    force: false,
    dryRun: false,
    verbose: false,
    help: false,
    resolveOriginalUrls: true,
    maxResolutions: null,
  };

  const readValue = (index, flag) => {
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${flag} 옵션에 값이 필요합니다.`);
    }
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case "--source":
        options.source = readValue(index, argument);
        index += 1;
        break;
      case "--year":
        options.year = Number.parseInt(readValue(index, argument), 10);
        index += 1;
        break;
      case "--max-per-query":
        options.maxPerQuery = Number.parseInt(readValue(index, argument), 10);
        index += 1;
        break;
      case "--config":
        options.configPath = resolve(process.cwd(), readValue(index, argument));
        index += 1;
        break;
      case "--output":
        options.outputPath = resolve(process.cwd(), readValue(index, argument));
        index += 1;
        break;
      case "--no-resolve":
        options.resolveOriginalUrls = false;
        break;
      case "--max-resolve":
        options.maxResolutions = Number.parseInt(readValue(index, argument), 10);
        index += 1;
        break;
      case "--force":
        options.force = true;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--verbose":
        options.verbose = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`알 수 없는 옵션입니다: ${argument}`);
    }
  }

  if (!new Set(["auto", "naver", "google"]).has(options.source)) {
    throw new Error("--source는 auto, naver, google 중 하나여야 합니다.");
  }
  if (options.year !== null && (options.year < 2000 || options.year > 2100)) {
    throw new Error("--year는 2000~2100 범위의 연도여야 합니다.");
  }
  if (
    options.maxPerQuery !== null &&
    (!Number.isInteger(options.maxPerQuery) || options.maxPerQuery < 1)
  ) {
    throw new Error("--max-per-query는 1 이상의 정수여야 합니다.");
  }

  return options;
}

async function readJson(path) {
  const contents = await readFile(path, "utf8");
  return JSON.parse(contents.replace(/^\uFEFF/, ""));
}

async function readJsonIfPresent(path) {
  try {
    return await readJson(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function validateConfiguration(config) {
  if (config?.schemaVersion !== 1) {
    throw new Error("source-config.json의 schemaVersion은 1이어야 합니다.");
  }
  if (config?.collectionPolicy?.frequency !== "daily") {
    throw new Error("collectionPolicy.frequency는 daily로 고정해야 합니다.");
  }
  if (config?.collectionPolicy?.timezone !== "Asia/Seoul") {
    throw new Error("collectionPolicy.timezone은 Asia/Seoul이어야 합니다.");
  }
  if (
    config?.scopeReviewAgent?.id !== "primary-union-scope-review" ||
    config.scopeReviewAgent.executionOrder !== "before_stage_classification" ||
    !config.scopeReviewAgent.ruleVersion
  ) {
    throw new Error(
      "scopeReviewAgent는 primary-union-scope-review의 선행 게이트여야 합니다.",
    );
  }
  if (!Array.isArray(config?.companies) || config.companies.length === 0) {
    throw new Error("하나 이상의 회사 설정이 필요합니다.");
  }
  const naverSource = config?.sources?.naver;
  if (
    !naverSource?.endpoint ||
    !Array.isArray(naverSource.clientIdEnvironmentVariables) ||
    !Array.isArray(naverSource.clientSecretEnvironmentVariables)
  ) {
    throw new Error("NAVER 뉴스 수집원 설정이 불완전합니다.");
  }
  if (!new Set(["api-hub", "legacy"]).has(naverSource.authentication)) {
    throw new Error("NAVER 인증 방식은 api-hub 또는 legacy여야 합니다.");
  }

  const companyIds = new Set();
  for (const company of config.companies) {
    if (!company.id || !company.name || !Array.isArray(company.aliases)) {
      throw new Error("모든 회사에는 id, name, aliases가 필요합니다.");
    }
    if (companyIds.has(company.id)) {
      throw new Error(`중복 회사 id입니다: ${company.id}`);
    }
    companyIds.add(company.id);
    if (!Array.isArray(company.queries) || company.queries.length === 0) {
      throw new Error(`${company.name}에 수집 쿼리가 없습니다.`);
    }
    if (!Array.isArray(company.bargainingUnits)) {
      throw new Error(`${company.name}의 bargainingUnits는 배열이어야 합니다.`);
    }
    if (
      !company.selection?.scale ||
      !company.selection?.industryImpact ||
      !company.selection?.mediaExposure ||
      !company.selection?.majorityUnion
    ) {
      throw new Error(`${company.name}의 회사 선정 메타가 누락되었습니다.`);
    }
    if (
      !new Set(["O", "X", "UNKNOWN"]).has(
        company.selection.majorityUnion.status,
      )
    ) {
      throw new Error(`${company.name}의 majorityUnion.status가 잘못되었습니다.`);
    }
  }

  const requiredStages = new Set([
    "preparation",
    "bargaining",
    "breakdown_mediation",
    "industrial_action",
    "tentative_agreement",
    "final_agreement",
    "manual_review",
  ]);
  const configuredStages = new Set(
    (config?.taxonomy?.stages ?? []).map((stage) => stage.code),
  );
  for (const stageCode of requiredStages) {
    if (!configuredStages.has(stageCode)) {
      throw new Error(`필수 단계가 누락되었습니다: ${stageCode}`);
    }
  }

  const patterns = [
    ...(config.relevanceSignals ?? []),
    ...config.taxonomy.stages.flatMap((stage) => stage.signals ?? []),
    ...(config.taxonomy.exceptionEvents ?? []).flatMap(
      (event) => event.patterns ?? [],
    ),
    ...Object.values(config.taxonomy.guards ?? {}).flatMap((guards) =>
      guards.flatMap((guard) => guard.patterns ?? []),
    ),
    ...(config.taxonomy.statusFramework?.explicitStateSignals ?? []).flatMap(
      (state) => state.patterns ?? [],
    ),
    ...Object.values(
      config.taxonomy.statusFramework?.eventStatePatterns ?? {},
    ).flat(),
    ...Object.values(
      config.taxonomy.statusFramework?.parallelStates ?? {},
    ).flatMap((states) => states.flatMap((state) => state.patterns ?? [])),
  ];
  for (const pattern of patterns) {
    try {
      new RegExp(pattern, "iu");
    } catch (error) {
      throw new Error(`잘못된 정규식 '${pattern}': ${error.message}`);
    }
  }

  const framework = config.taxonomy.statusFramework;
  const requiredFrameworkCodes = new Set([
    "U",
    "S0",
    "S1",
    "S2",
    "S3",
    "S4",
    "S5",
    "S6",
    "S7",
  ]);
  const frameworkCodes = new Set(
    (framework?.states ?? []).map((state) => state.code),
  );
  for (const code of requiredFrameworkCodes) {
    if (!frameworkCodes.has(code)) {
      throw new Error(`상태 프레임워크 코드가 누락되었습니다: ${code}`);
    }
  }
  const requiredEventStates = new Set([
    "planned",
    "occurred",
    "cancelled",
    "corrected",
    "disputed",
  ]);
  for (const eventState of requiredEventStates) {
    if (!framework.eventStates.includes(eventState)) {
      throw new Error(`eventState 값이 누락되었습니다: ${eventState}`);
    }
  }
}

function kstParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function kstDateKey(date) {
  const { year, month, day } = kstParts(date);
  return `${year}-${month}-${day}`;
}

function currentKstYear(date) {
  return Number.parseInt(kstParts(date).year, 10);
}

function firstEnvironmentValue(names) {
  for (const name of names ?? []) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

function naverCredentials(config) {
  const source = config.sources.naver;
  const clientId = firstEnvironmentValue(
    source.clientIdEnvironmentVariables,
  );
  const clientSecret = firstEnvironmentValue(
    source.clientSecretEnvironmentVariables,
  );
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function naverAuthenticationHeaders(source, credentials) {
  if (source.authentication === "api-hub") {
    return {
      "X-NCP-APIGW-API-KEY-ID": credentials.clientId,
      "X-NCP-APIGW-API-KEY": credentials.clientSecret,
    };
  }
  if (source.authentication === "legacy") {
    return {
      "X-Naver-Client-Id": credentials.clientId,
      "X-Naver-Client-Secret": credentials.clientSecret,
    };
  }
  throw new Error(`지원하지 않는 NAVER 인증 방식입니다: ${source.authentication}`);
}

function decodeHtmlEntities(value) {
  const namedEntities = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return String(value ?? "")
    .replace(/&#(\d+);/g, (_, code) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&#x([\da-f]+);/gi, (_, code) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(/&([a-z]+);/gi, (entity, name) =>
      Object.hasOwn(namedEntities, name.toLowerCase())
        ? namedEntities[name.toLowerCase()]
        : entity,
    );
}

function cleanText(value) {
  return decodeHtmlEntities(value)
    .replace(/<[^>]*>/g, " ")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 같은 회사를 라틴 약칭과 한글 음차로 함께 부른다. 기사 제목은 "LG화학"과 "엘지화학",
 * "SK하이닉스"와 "에스케이하이닉스"를 섞어 쓰는데, 별칭 목록에 두 표기를 모두 적어 두는
 * 것만으로는 적어 두지 않은 조합("㈜엘지디스플레이" 같은)을 계속 놓친다. 그래서 비교
 * 단계에서 음차를 약칭으로 접어 한 표기로 만든다. 제목과 별칭이 같은 함수를 지나므로
 * 접는 방향은 한쪽만 정하면 된다.
 */
const BRAND_TRANSLITERATIONS = [
  ["에이치디", "hd"],
  ["에스케이", "sk"],
  ["엘지", "lg"],
  ["케이비", "kb"],
  ["지엠", "gm"],
];

function foldBrandTransliterations(value) {
  let folded = value;
  for (const [hangul, latin] of BRAND_TRANSLITERATIONS) {
    folded = folded.split(hangul).join(latin);
  }
  return folded;
}

function comparableText(value) {
  return foldBrandTransliterations(
    cleanText(value).toLocaleLowerCase("ko-KR").replace(/[^\p{L}\p{N}]/gu, ""),
  );
}

function normalizedTitleKey(value) {
  return cleanText(value)
    .replace(/^\s*(?:\[[^\]]{1,20}\]|【[^】]{1,20}】)\s*/g, "")
    .toLocaleLowerCase("ko-KR")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function canonicalizeUrl(value) {
  try {
    const url = new URL(decodeHtmlEntities(value));
    if (!new Set(["http:", "https:"]).has(url.protocol)) return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    const removableParameters = [
      "fbclid",
      "gclid",
      "oc",
      "ref",
      "source",
      "spm",
    ];
    for (const name of [...url.searchParams.keys()]) {
      if (name.toLowerCase().startsWith("utm_") || removableParameters.includes(name)) {
        url.searchParams.delete(name);
      }
    }
    url.searchParams.sort();
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return null;
  }
}

function inferMedia(urlValue) {
  try {
    const url = new URL(urlValue);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "n.news.naver.com") {
      const oid = url.searchParams.get("oid") ?? url.pathname.match(/article\/(\d{3})\//)?.[1];
      if (oid && NAVER_MEDIA_BY_OID[oid]) return NAVER_MEDIA_BY_OID[oid];
    }
    for (const [domain, media] of KNOWN_MEDIA_BY_HOST) {
      if (host === domain || host.endsWith(`.${domain}`)) return media;
    }
    return host;
  } catch {
    return "매체 미상";
  }
}

function parsePublishedAt(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function retryDelay(response, attempt) {
  const retryAfter = response?.headers?.get("retry-after");
  if (retryAfter) {
    const seconds = Number.parseFloat(retryAfter);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1_000, 30_000);
  }
  return Math.min(750 * 2 ** attempt + Math.random() * 250, 10_000);
}

async function fetchWithRetry(url, init, policy) {
  let lastError;
  for (let attempt = 0; attempt < policy.maxRetries; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(policy.requestTimeoutMs),
      });
      if (response.ok) return response;
      const retryable = response.status === 429 || response.status >= 500;
      const error = new Error(`HTTP ${response.status} ${response.statusText}`);
      if (!retryable) {
        error.nonRetryable = true;
        throw error;
      }
      if (attempt === policy.maxRetries - 1) throw error;
      lastError = error;
      await delay(retryDelay(response, attempt));
    } catch (error) {
      lastError = error;
      if (error?.nonRetryable) throw error;
      if (attempt === policy.maxRetries - 1) break;
      await delay(retryDelay(null, attempt));
    }
  }
  throw lastError ?? new Error("뉴스 수집 요청이 실패했습니다.");
}

async function fetchNaverNews(query, maxItems, config, credentials) {
  const source = config.sources.naver;
  const url = new URL(source.endpoint);
  url.searchParams.set("query", query);
  url.searchParams.set("display", String(Math.min(maxItems, 100)));
  url.searchParams.set("start", "1");
  url.searchParams.set("sort", source.sort ?? "date");

  const response = await fetchWithRetry(
    url,
    {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        ...naverAuthenticationHeaders(source, credentials),
      },
    },
    config.collectionPolicy,
  );
  const payload = await response.json();
  if (!Array.isArray(payload.items)) {
    throw new Error("네이버 뉴스 API 응답에 items 배열이 없습니다.");
  }

  return payload.items.slice(0, maxItems).map((item) => {
    const originalUrl = canonicalizeUrl(item.originallink);
    const urlValue = originalUrl ?? canonicalizeUrl(item.link);
    return {
      title: cleanText(item.title),
      media: urlValue ? inferMedia(urlValue) : "매체 미상",
      publishedAt: parsePublishedAt(item.pubDate),
      url: urlValue,
      originalUrl,
      collectionSources: ["naver"],
    };
  });
}

function nodeText(value) {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (value && typeof value === "object") {
    return String(value["#text"] ?? value.__cdata ?? "");
  }
  return "";
}

async function fetchGoogleNews(query, maxItems, year, config) {
  const source = config.sources.googleNews;
  const url = new URL(source.endpoint);
  const datedQuery = `${query}${/after:/.test(query) ? "" : ` after:${year}-01-01`}${/before:/.test(query) ? "" : ` before:${year + 1}-01-01`}`;
  url.searchParams.set("q", datedQuery);
  url.searchParams.set("hl", source.language);
  url.searchParams.set("gl", source.country);
  url.searchParams.set("ceid", source.edition);

  const response = await fetchWithRetry(
    url,
    {
      headers: {
        Accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
        "User-Agent": USER_AGENT,
      },
    },
    config.collectionPolicy,
  );
  const xml = await response.text();
  const { XMLParser } = await import("fast-xml-parser");
  const parser = new XMLParser({
    ignoreAttributes: false,
    processEntities: false,
    removeNSPrefix: true,
    trimValues: true,
  });
  const payload = parser.parse(xml);
  const rssItems = payload?.rss?.channel?.item;
  const items = Array.isArray(rssItems) ? rssItems : rssItems ? [rssItems] : [];

  return items.slice(0, maxItems).map((item) => {
    const media = cleanText(nodeText(item.source)) || "매체 미상";
    let title = cleanText(nodeText(item.title));
    const mediaSuffix = ` - ${media}`;
    if (media !== "매체 미상" && title.endsWith(mediaSuffix)) {
      title = title.slice(0, -mediaSuffix.length).trim();
    }
    return {
      title,
      media,
      publishedAt: parsePublishedAt(nodeText(item.pubDate)),
      url: canonicalizeUrl(nodeText(item.link)),
      originalUrl: null,
      collectionSources: ["google-news-rss"],
    };
  });
}

function matchesPattern(value, pattern) {
  return new RegExp(pattern, "iu").test(value);
}

function countPatternMatches(value, pattern) {
  const expression = new RegExp(pattern, "giu");
  return [...value.matchAll(expression)].length;
}

function hasRelevantSignal(title, config) {
  return config.relevanceSignals.some((pattern) => matchesPattern(title, pattern));
}

function mergeRecord(left, right) {
  const rank = (record) => {
    let score = record.collectionSources.includes("naver") ? 3 : 0;
    if (!record.url.includes("news.google.com")) score += 2;
    if (record.media && !record.media.includes(".")) score += 1;
    return score;
  };
  const preferred = rank(right) > rank(left) ? right : left;
  return {
    ...preferred,
    originalUrl: preferred.originalUrl ?? left.originalUrl ?? right.originalUrl,
    originCompanyIds: [
      ...new Set([...left.originCompanyIds, ...right.originCompanyIds]),
    ],
    collectionSources: [
      ...new Set([...left.collectionSources, ...right.collectionSources]),
    ],
  };
}

function deduplicateBy(records, keyFunction) {
  const deduplicated = new Map();
  for (const record of records) {
    const key = keyFunction(record);
    if (!key) continue;
    const existing = deduplicated.get(key);
    deduplicated.set(key, existing ? mergeRecord(existing, record) : record);
  }
  return [...deduplicated.values()];
}

function guardForStage(title, stageCode, taxonomy) {
  for (const kind of ["negation", "future"]) {
    for (const guard of taxonomy.guards?.[kind] ?? []) {
      if (!guard.stageCodes.includes(stageCode)) continue;
      if ((guard.patterns ?? []).some((pattern) => matchesPattern(title, pattern))) {
        return {
          kind,
          fallbackStage: guard.fallbackStage ?? "manual_review",
        };
      }
    }
  }
  return null;
}

function stageReference(stageCode, stagesByCode) {
  const stage = stagesByCode.get(stageCode) ?? stagesByCode.get("manual_review");
  return { code: stage.code, label: stage.label };
}

function classifyStage(title, taxonomy) {
  const stagesByCode = new Map(
    taxonomy.stages.map((stage) => [stage.code, stage]),
  );

  for (const exception of taxonomy.exceptionEvents ?? []) {
    const matched = exception.patterns.some((pattern) =>
      matchesPattern(title, pattern),
    );
    if (!matched) continue;

    if (exception.respectGuards) {
      const guard = guardForStage(title, exception.stage, taxonomy);
      if (guard) {
        return {
          stage: stageReference(guard.fallbackStage, stagesByCode),
          suggestedStage: stageReference(exception.stage, stagesByCode),
          eventType: guard.kind === "future" ? "future_plan" : "negated_signal",
          transitionHint: "hold_before_suggested_stage",
          confidence: 0.46,
          needsReview: true,
          reasonCodes: [`${guard.kind}_expression_guard`],
        };
      }
    }

    return {
      stage: stageReference(exception.stage, stagesByCode),
      suggestedStage: null,
      eventType: exception.eventType,
      transitionHint: exception.transitionHint,
      confidence: exception.needsReview ? 0.82 : 0.9,
      needsReview: Boolean(exception.needsReview),
      reasonCodes: ["exception_transition_rule"],
    };
  }

  const activeCandidates = [];
  const guardedCandidates = [];
  for (const stage of taxonomy.stages) {
    if (stage.code === "manual_review") continue;
    const matchCount = (stage.signals ?? []).reduce(
      (total, pattern) => total + countPatternMatches(title, pattern),
      0,
    );
    if (matchCount === 0) continue;
    const guard = guardForStage(title, stage.code, taxonomy);
    const candidate = {
      stage,
      matchCount,
      score: stage.order + Math.min(matchCount, 3) * 2,
      guard,
    };
    if (guard) guardedCandidates.push(candidate);
    else activeCandidates.push(candidate);
  }

  activeCandidates.sort((left, right) => right.score - left.score);
  guardedCandidates.sort((left, right) => right.score - left.score);

  if (activeCandidates.length > 0) {
    const winner = activeCandidates[0];
    const guarded = guardedCandidates[0] ?? null;
    return {
      stage: stageReference(winner.stage.code, stagesByCode),
      suggestedStage: guarded
        ? stageReference(guarded.stage.code, stagesByCode)
        : null,
      eventType: guarded
        ? guarded.guard.kind === "future"
          ? "future_plan"
          : "negated_signal"
        : "stage_update",
      transitionHint: guarded ? "hold_before_suggested_stage" : "evaluate_by_date",
      confidence: Math.min(0.94, 0.66 + winner.matchCount * 0.08),
      needsReview: Boolean(guarded),
      reasonCodes: guarded
        ? ["stage_signal", `${guarded.guard.kind}_expression_guard`]
        : ["stage_signal"],
    };
  }

  if (guardedCandidates.length > 0) {
    const guarded = guardedCandidates[0];
    return {
      stage: stageReference(guarded.guard.fallbackStage, stagesByCode),
      suggestedStage: stageReference(guarded.stage.code, stagesByCode),
      eventType:
        guarded.guard.kind === "future" ? "future_plan" : "negated_signal",
      transitionHint: "hold_before_suggested_stage",
      confidence: 0.42,
      needsReview: true,
      reasonCodes: [`${guarded.guard.kind}_expression_guard`],
    };
  }

  return {
    stage: stageReference("manual_review", stagesByCode),
    suggestedStage: null,
    eventType: "unclassified",
    transitionHint: "manual_review",
    confidence: 0.3,
    needsReview: true,
    reasonCodes: ["no_stage_signal"],
  };
}

function firstParallelState(title, definitions) {
  const matches = [];
  for (const definition of definitions ?? []) {
    if (
      (definition.patterns ?? []).some((pattern) =>
        matchesPattern(title, pattern),
      )
    ) {
      matches.push({
        code: definition.code,
        label: definition.label,
        eventState: definition.eventState,
      });
    }
  }
  return matches.find((state) => state.eventState === "disputed") ?? matches[0] ?? null;
}

function frameworkStateDefinition(framework, code) {
  return (
    framework.states.find((state) => state.code === code) ??
    framework.states.find((state) => state.code === "U")
  );
}

function eventStatePatternMatches(title, framework, eventState) {
  return (framework.eventStatePatterns?.[eventState] ?? []).some((pattern) =>
    matchesPattern(title, pattern),
  );
}

function deriveEventState(
  title,
  stageClassification,
  framework,
  disputeState,
  agreementState,
) {
  if (eventStatePatternMatches(title, framework, "corrected")) {
    return "corrected";
  }

  const occurredExceptionEvents = new Set([
    "tentative_rejected",
    "rejected_then_action_resumed",
    "renewed_bargaining_broken",
    "agreement_failed",
  ]);
  if (occurredExceptionEvents.has(stageClassification.eventType)) {
    return "occurred";
  }
  if (
    disputeState.eventState === "cancelled" ||
    eventStatePatternMatches(title, framework, "cancelled")
  ) {
    return "cancelled";
  }
  if (
    stageClassification.eventType === "future_plan" ||
    disputeState.eventState === "planned" ||
    agreementState.eventState === "planned" ||
    eventStatePatternMatches(title, framework, "planned")
  ) {
    return "planned";
  }
  if (
    stageClassification.eventType === "negated_signal" ||
    agreementState.eventState === "disputed" ||
    eventStatePatternMatches(title, framework, "disputed")
  ) {
    return "disputed";
  }
  return "occurred";
}

function representationFromScope(scope) {
  switch (scope) {
    case "single":
      return {
        code: "SINGLE_UNION",
        label: "교섭단위 확인",
        eventState: "occurred",
      };
    case "multiple":
      return {
        code: "MULTI_UNION",
        label: "복수 교섭단위 명시",
        eventState: "occurred",
      };
    case "inferred_single":
      return {
        code: "SINGLE_UNION",
        label: "단일 교섭단위 추론",
        eventState: "occurred",
      };
    case "public_record_default":
      return {
        code: "SINGLE_UNION",
        label: "공개 기록 교섭 테이블로 연결",
        eventState: "occurred",
      };
    default:
      return {
        code: "MULTI_UNION",
        label: "교섭단위 불명",
        eventState: "disputed",
      };
  }
}

function aggregateRepresentationState(companies, explicitRepresentation) {
  if (explicitRepresentation) return explicitRepresentation;
  const representations = companies.map(
    (company) => company.representationState,
  );
  if (
    companies.some((company) => company.bargainingUnitScope === "unspecified")
  ) {
    return {
      code: "MULTI_UNION",
      label: "교섭단위 불명",
      eventState: "disputed",
    };
  }
  const codes = new Set(representations.map((state) => state.code));
  if (codes.size > 1) {
    return {
      code: "MULTI_UNION",
      label: "복수 대표성 맥락",
      eventState: "disputed",
    };
  }
  return representations[0] ?? {
    code: "MULTI_UNION",
    label: "교섭단위 불명",
    eventState: "disputed",
  };
}

function deriveFrameworkClassification(
  title,
  stageClassification,
  companies,
  taxonomy,
) {
  const framework = taxonomy.statusFramework;
  let disputeState =
    firstParallelState(title, framework.parallelStates.dispute) ?? {
      code: "NONE",
      label: "없음",
      eventState: "occurred",
    };
  const explicitRepresentation = firstParallelState(
    title,
    framework.parallelStates.representation,
  );
  const representationState = aggregateRepresentationState(
    companies,
    explicitRepresentation,
  );
  let agreementState =
    firstParallelState(title, framework.parallelStates.agreement) ?? {
      code: "NONE",
      label: "없음",
      eventState: "occurred",
    };
  const agreementLifecycleState = firstParallelState(
    title,
    framework.parallelStates.agreementLifecycle,
  );

  if (disputeState.code === "MEDIATION_SETTLED") {
    agreementState = {
      code: "EFFECTIVE",
      label: "조정 성립 합의",
      eventState: "occurred",
    };
  } else if (disputeState.code === "ARBITRATION_AWARD") {
    agreementState = {
      code: "EFFECTIVE",
      label: "중재재정 효력",
      eventState: "occurred",
    };
  }
  let eventState = deriveEventState(
    title,
    stageClassification,
    framework,
    disputeState,
    agreementState,
  );

  const rejectionConfirmed = ["tentative_rejected", "rejected_then_action_resumed"].includes(stageClassification.eventType) && confirmedAgreementRejection(title);
  const hasExplicitReopenEvidence = rejectionConfirmed || matchesPattern(
    title,
    "재교섭|재협상|교섭\\s*재개|협상\\s*재개",
  );
  const exceptionCode = {
    tentative_rejected: hasExplicitReopenEvidence ? "S3" : "U",
    rejected_then_action_resumed: hasExplicitReopenEvidence ? "S3" : "U",
    bargaining_resumed: "S3",
    renewed_bargaining_broken: "S4",
    agreement_failed: "U",
    industrial_action_withdrawn: "U",
  }[stageClassification.eventType];
  let statusCode =
    exceptionCode ?? framework.defaultStageMap[stageClassification.stage.code] ?? "U";
  let statusBasis = exceptionCode ? "exception_transition" : "stage_mapping";

  // 파업·쟁의행위 찬반투표는 인준 투표가 아니다. 그런데 제목 뒤쪽에 "임단협"이 들어
  // 있으면 S6(인준·서명 대기) 패턴에 걸려, 파업으로 가는 상황이 타결 직전으로 표시된다.
  // 2026-08-11 후보의 "현대차 노조, 오늘 파업 찬반투표...임단협 갈등 고조"가 그 사례다.
  const isStrikeVoteTitle = matchesPattern(
    title,
    "(?:쟁의행위|파업).{0,8}찬반투표|찬반투표.{0,12}(?:쟁의행위|파업)",
  );
  const voteEvent = ratificationEvent(title);
  const explicitState = framework.explicitStateSignals.find(
    (signal) =>
      !(signal.code === "S6" && (isStrikeVoteTitle || (voteEvent && !voteEvent.ratified))) &&
      signal.patterns.some((pattern) => matchesPattern(title, pattern)),
  );
  if (
    explicitState &&
    !new Set([
      "tentative_rejected",
      "rejected_then_action_resumed",
      "agreement_failed",
    ]).has(stageClassification.eventType)
  ) {
    const baseNumber = Number.parseInt(statusCode.slice(1), 10);
    if (explicitState.code !== "S2" || !Number.isFinite(baseNumber) || baseNumber <= 2) {
      statusCode = explicitState.code;
      statusBasis = "explicit_status_signal";
    }
  }

  const breakdownStage = taxonomy.stages.find(
    (stage) => stage.code === "breakdown_mediation",
  );
  const hasActualImpasseOrMediation = (breakdownStage?.signals ?? []).some(
    (pattern) => matchesPattern(title, pattern),
  ) && !guardForStage(title, "breakdown_mediation", taxonomy);

  if (disputeState.code === "MEDIATION_SETTLED") {
    statusCode = "S7";
    statusBasis = "mediation_settled";
  } else if (disputeState.code === "ARBITRATION_AWARD") {
    statusCode = "S7";
    statusBasis = "arbitration_award";
  } else if (
    new Set(["ARBITRATION_ACTIVE", "ADMINISTRATIVE_GUIDANCE"]).has(
      disputeState.code,
    )
  ) {
    statusCode = "U";
    statusBasis = "retain_only";
  }
  const isStrikeOnlyEvidence = new Set([
    "STRIKE_VOTE_SCHEDULED",
    "STRIKE_VOTE_PASSED",
    "STRIKE_ANNOUNCED",
    "STRIKE_ACTIVE",
    "STRIKE_SUSPENDED_OR_RETURNED",
  ]).has(disputeState.code) || matchesPattern(
    title,
    "(?:쟁의행위|파업).{0,8}찬반투표|찬반투표.{0,12}(?:쟁의행위|파업)",
  );

  const activeNonIndustrialStages = taxonomy.stages
    .filter(
      (stage) =>
        !new Set(["industrial_action", "manual_review"]).has(stage.code) &&
        (stage.signals ?? []).some((pattern) => matchesPattern(title, pattern)) &&
        !guardForStage(title, stage.code, taxonomy),
    )
    .sort((left, right) => right.order - left.order);
  if (
    stageClassification.stage.code === "industrial_action" &&
    !exceptionCode &&
    !explicitState &&
    activeNonIndustrialStages.length > 0
  ) {
    statusCode =
      framework.defaultStageMap[activeNonIndustrialStages[0].code] ?? "U";
    statusBasis = "concurrent_main_stage_signal";
  }
  const strikeDisputeWithoutMainEvidence =
    isStrikeOnlyEvidence &&
    !hasActualImpasseOrMediation &&
    activeNonIndustrialStages.length === 0 &&
    !explicitState;

  if (strikeDisputeWithoutMainEvidence && statusCode === "S4") {
    statusCode = "U";
    statusBasis = "retain_only";
  }
  if (
    stageClassification.stage.code === "industrial_action" &&
    hasActualImpasseOrMediation
  ) {
    statusCode = "S4";
    statusBasis = "explicit_impasse_or_mediation";
  }

  if (
    agreementState.code === "REPORTED" &&
    !new Set(["S5", "S6", "S7"]).has(statusCode)
  ) {
    statusCode = "U";
    statusBasis = "ambiguous_agreement_report";
  } else if (
    agreementState.code === "REPORTED" &&
    stageClassification.stage.code === "final_agreement" &&
    !explicitState
  ) {
    statusCode = "U";
    statusBasis = "ambiguous_agreement_report";
  }

  if (voteEvent && !exceptionCode && statusCode !== "S7") {
    if (voteEvent.planned) {
      agreementState = { code: "RATIFICATION_SCHEDULED", label: "합의안 투표 예정", eventState: "planned" };
      // Re-evaluate only the agreement event, without the future vote clause.
      const agreementText = title.split(/(?:\.{2,}|…+|·{2,}|[,;])/u)
        .find(part => /잠정\s*합의/u.test(part) && !/(?:찬반\s*투표|조합원\s*투표|인준)/u.test(part));
      if (agreementText && !/잠정\s*합의.{0,8}(?:예정|전망|추진|목표|기대|가능성)/u.test(agreementText) && !guardForStage(agreementText, "tentative_agreement", taxonomy)) {
        statusCode = "S5";
        statusBasis = "tentative_agreement_before_planned_vote";
        eventState = "occurred";
      } else {
        eventState = "planned";
      }
    } else {
      statusCode = voteEvent.ratified ? "S6" : "S5";
      statusBasis = voteEvent.ratified ? "ratification_passed" : "vote_without_approval";
      agreementState = { code: voteEvent.ratified ? "RATIFIED" : "RATIFICATION_IN_PROGRESS", label: voteEvent.ratified ? "잠정합의안 가결" : "합의안 투표 결과 미확인", eventState: "occurred" };
      eventState = "occurred";
    }
  }
  if (rejectionConfirmed) {
    agreementState = { code: "RATIFICATION_REJECTED", label: "잠정합의안 부결", eventState: "occurred" };
    eventState = "occurred";
  }
  if (statusCode === "S6" && /(?:가결|통과|승인|인준).{0,12}(?:않|못|여부|가능|예정|전망|예상|기대|될|되면|불발|실패|추진|위한|촉구|필요|목표)/u.test(title)) {
    statusCode = "S5"; statusBasis = "retain_only";
    agreementState = {code:"TENTATIVE_AGREEMENT",label:"합의안 가결 미확인",eventState:"occurred"};
  }
  if (statusCode === "S7" && (/(?:노조만|사측만|회사만|일방|단독).{0,25}(?:서명|날인)/u.test(title) || /(?:서명|날인|체결|조인식)(?:을|에|은|는|이|가)?\s*(?:하지\s*않|못했|거부|불발|무산|예정|하기로|할\s*계획|대기)/u.test(title))) {
    statusCode = "S5";
    statusBasis = "retain_only";
    agreementState = {code:"SIGNING_PENDING",label:"협약 체결 미확인",eventState:"planned"};
  }
  const status = frameworkStateDefinition(framework, statusCode);
  const retainMainState =
    eventState !== "occurred" ||
    stageClassification.transitionHint === "retain_main_state" ||
    strikeDisputeWithoutMainEvidence ||
    statusBasis === "retain_only" ||
    statusBasis === "ambiguous_agreement_report" ||
    (statusCode === "U" && exceptionCode === "U") ||
    (new Set(["tentative_rejected", "rejected_then_action_resumed"]).has(
      stageClassification.eventType,
    ) && !hasExplicitReopenEvidence);

  return {
    statusCode: status.code,
    statusName: status.name,
    statusLabel: status.label,
    eventState,
    eventStateCode: framework.frameworkEventStateCodes[eventState],
    retainMainState,
    statusBasis,
    parallelStates: {
      dispute: {
        ...disputeState,
        eventStateCode:
          framework.frameworkEventStateCodes[disputeState.eventState],
      },
      representation: {
        ...representationState,
        eventStateCode:
          framework.frameworkEventStateCodes[representationState.eventState],
      },
      agreement: {
        ...agreementState,
        eventStateCode:
          framework.frameworkEventStateCodes[agreementState.eventState],
      },
      agreementLifecycle: agreementLifecycleState
        ? {
            ...agreementLifecycleState,
            eventStateCode:
              framework.frameworkEventStateCodes[
                agreementLifecycleState.eventState
              ],
          }
        : null,
    },
    needsReview:
      statusBasis === "ambiguous_agreement_report" ||
      (statusCode === "U" && exceptionCode === "U"),
  };
}

function matchingAliases(title, aliases) {
  const comparableTitle = comparableText(title);
  return aliases.filter((alias) => comparableTitle.includes(comparableText(alias)));
}

function classifyEmploymentScope(title, company, unitMatches, config) {
  // 법인명과 노조 표현이 제목에서 붙어 있는 경우만 보면 대부분을 놓친다. 실제 제목은
  // "현대제철, 임단협 마무리..노조 잠정합의안 가결"처럼 사이에 다른 말이 끼고,
  // "포스코 노사, 단체교섭 조정기간 연장"처럼 "노사"를 쓰는 경우도 많다.
  //
  // 그래서 법인명 뒤 일정 거리 안에 노조 표현이 있으면 같은 사건으로 본다. 느슨해 보이지만
  // 하청 사건은 "사내하청 노조"처럼 배제 어휘를 함께 쓰므로 아래 배제 분기가 먼저 걸러내고,
  // 노사협의회 기사는 그 앞의 works-council 분기가 잡는다. 복수 법인이 섞인 제목은
  // 반영 단계에서 따로 막는다.
  const UNION_PHRASE_WINDOW = 20;
  const UNION_WORDS = ["노조", "노동조합", "지부", "노사"];
  const unionWords = UNION_WORDS.map((word) => comparableText(word));
  const loweredTitle = cleanText(title).toLocaleLowerCase("ko-KR");
  // 별칭 뒤가 단어 경계여야 한다. "삼성전자서비스 노사, 임단협 체결"은 별칭
  // "삼성전자"로 시작하는 다른 법인이다. 경계를 보지 않았던 때 이 기사가 삼성전자의
  // 2026년 조인식 기록을 덮어쓰려고 했다(2026-09-17 재현). 조사 한 글자와
  // 붙여 쓴 노조·노사 표현은 그대로 허용한다.
  const hasCompanyUnionPhrase = company.aliases.some((alias) => {
    const loweredAlias = cleanText(alias).toLocaleLowerCase("ko-KR");
    let searchFrom = loweredTitle.indexOf(loweredAlias);
    while (searchFrom >= 0) {
      const rest = loweredTitle.slice(searchFrom + loweredAlias.length);
      const boundary =
        /^(?:$|[\s\p{P}\p{S}]|[도의은는이가와과](?:$|[\s\p{P}\p{S}]))/u.test(rest) ||
        UNION_WORDS.some((word) => rest.startsWith(word));
      if (boundary) {
        const window = comparableText(rest).slice(0, UNION_PHRASE_WINDOW);
        if (unionWords.some((word) => window.includes(word))) return true;
      }
      searchFrom = loweredTitle.indexOf(loweredAlias, searchFrom + 1);
    }
    return false;
  });
  // "현대차 임금협상 잠정합의", "HD현대중공업 임단협 결렬"처럼 노조·노사라는 말 없이 법인의
  // 교섭 자체를 주어로 쓰는 제목이 많다. 법인의 임단협·임금협상은 그 법인이 직접 고용한
  // 근로자의 노조와 맺는 것이라 "법인명 노사"와 같은 근거로 본다. 2026-09-15 배치에서
  // 이 표현만 가진 직영 기사 100건이 검토 대기로 빠져 현대중공업 결렬·파업이 보이지 않았다.
  //
  // 대신 법인명 뒤가 단어 경계여야 한다. "카카오뱅크 임단협", "현대차그룹 첫 임단협"은
  // 별칭이 다른 법인 이름의 앞부분일 뿐이다. 공백·문장부호나 조사 한 글자만 허용한다.
  const bargainingTerms = [
    "임단협",
    "임·단협",
    "임금협상",
    "임금교섭",
    "임금협약",
    "단체교섭",
    "단체협상",
    "단체협약",
    "본교섭",
    "실무교섭",
    "교섭요구안",
    "교섭창구",
    "교섭대표",
  ].map((word) => comparableText(word));
  const hasCompanyBargainingTerm = company.aliases.some((alias) => {
    const loweredAlias = cleanText(alias).toLocaleLowerCase("ko-KR");
    let searchFrom = loweredTitle.indexOf(loweredAlias);
    while (searchFrom >= 0) {
      const rest = loweredTitle.slice(searchFrom + loweredAlias.length);
      const boundary = /^(?:$|[\s\p{P}\p{S}]|[도의은는이가와과](?:$|[\s\p{P}\p{S}]))/u.test(rest);
      if (boundary) {
        const window = comparableText(rest).slice(0, UNION_PHRASE_WINDOW);
        if (bargainingTerms.some((word) => window.includes(word))) return true;
      }
      searchFrom = loweredTitle.indexOf(loweredAlias, searchFrom + 1);
    }
    return false;
  });
  const hasDirectUnionUnit = unitMatches.some(
    (unit) => unit.id !== "works-council",
  );
  const hasWorksCouncilOnly =
    unitMatches.length > 0 && !hasDirectUnionUnit;

  // 등록된 교섭단위 별칭이 제목에 나오면 직접고용이 확정된다. 그런데 한국 노동 보도는
  // 대개 "현대차 노조"처럼 약칭만 쓰고 정식 지부명을 생략한다. 그 경우까지 격리하면
  // 실제로는 원청 직영 교섭 기사인데 전체의 79%가 검토 대기로 빠진다(2026-08-11 실측).
  //
  // 배제 어휘(하청·사내협력사·용역·파견·계열사)는 정밀도가 높아서, 하청 기사는 아래
  // 배제 분기에서 먼저 걸러진다. 그래서 "회사명+노조" 표현이 있고 배제 신호가 하나도
  // 없고, 그 법인에 등록된 교섭단위가 전부 직접고용 단위라면 직접고용으로 본다.
  //
  // 이 경로는 근거가 약하므로 등급을 낮춰 기록한다. 원문 URL 확인·단일 법인·단계 규칙
  // 게이트는 그대로 적용되므로, 이 판정만으로 공개 단계가 바뀌지는 않는다.
  // 주의: 레지스트리에 하청 교섭단위를 추가하면 이 조건이 자동으로 꺼져야 한다.
  const configuredDirectUnits = (company.bargainingUnits ?? []).filter(
    (unit) => unit.id !== "works-council",
  );
  const registryListsOnlyDirectUnits =
    configuredDirectUnits.length > 0 &&
    !configuredDirectUnits.some((unit) =>
      ["하청", "비정규", "협력", "사내", "파견", "용역"].some((marker) =>
        (unit.name ?? "").includes(marker),
      ),
    );
  const hasCompanyUnionPhraseEvidence =
    hasCompanyUnionPhrase && registryListsOnlyDirectUnits;
  const hasCompanyBargainingTermEvidence =
    !hasCompanyUnionPhrase && hasCompanyBargainingTerm && registryListsOnlyDirectUnits;
  const hasSubcontractorSignal = config.scopePolicy.subcontractorSignals.some(
    (pattern) => matchesPattern(title, pattern),
  );
  const hasAffiliateSignal = config.scopePolicy.affiliateSignals.some((pattern) =>
    matchesPattern(title, pattern),
  );
  const hasDirectEvidence =
    hasDirectUnionUnit || hasCompanyUnionPhraseEvidence || hasCompanyBargainingTermEvidence;

  // 혼재로 볼 수 있는 건 정식 지부명이 확인된 강한 근거와 배제 신호가 함께 있을 때다.
  // "한화오션 하청 노조"처럼 약칭 근거와 하청 신호가 겹치는 건 그냥 하청 사건이므로,
  // 여기서 걸러지지 않고 아래 배제 분기로 내려가야 한다.
  if (hasDirectUnionUnit && (hasSubcontractorSignal || hasAffiliateSignal)) {
    return {
      scopeClassification: "MIXED_NEEDS_SPLIT",
      includeInPrimaryDashboard: false,
      directEmployerMatch: true,
      coveredWorkerRelation: "MIXED_OR_UNRESOLVED",
      reasonCodes: ["direct_and_excluded_scope_signals"],
    };
  }
  if (hasSubcontractorSignal) {
    return {
      scopeClassification: "SUBCONTRACTOR_UNION_EXCLUDED",
      includeInPrimaryDashboard: false,
      directEmployerMatch: false,
      coveredWorkerRelation: "SUBCONTRACTOR_OR_NON_DIRECT",
      reasonCodes: ["subcontractor_signal"],
    };
  }
  if (hasAffiliateSignal) {
    return {
      scopeClassification: "AFFILIATE_UNION_EXCLUDED",
      includeInPrimaryDashboard: false,
      directEmployerMatch: false,
      coveredWorkerRelation: "AFFILIATE",
      reasonCodes: ["affiliate_union_signal"],
    };
  }
  if (hasWorksCouncilOnly) {
    return {
      scopeClassification: "UNKNOWN_REVIEW",
      includeInPrimaryDashboard: false,
      directEmployerMatch: true,
      coveredWorkerRelation: "WORKS_COUNCIL_NOT_UNION",
      reasonCodes: ["works_council_not_collective_bargaining_union"],
    };
  }
  if (hasDirectEvidence) {
    return {
      scopeClassification: "PRIMARY_DIRECT_UNION",
      includeInPrimaryDashboard: true,
      directEmployerMatch: true,
      coveredWorkerRelation: "DIRECT",
      // 어느 경로로 직접고용을 인정했는지 감사에 남긴다. 약한 경로로 들어온 기록은
      // 사람 검증 때 우선 확인 대상이다.
      scopeEvidenceTier: hasDirectUnionUnit
        ? "CONFIGURED_UNION_ALIAS"
        : hasCompanyUnionPhraseEvidence
          ? "COMPANY_UNION_PHRASE_NO_EXCLUSION_SIGNAL"
          : "COMPANY_BARGAINING_TERM_NO_EXCLUSION_SIGNAL",
      reasonCodes: [
        hasDirectUnionUnit
          ? "configured_direct_union_alias"
          : hasCompanyUnionPhraseEvidence
            ? "company_union_phrase"
            : "company_bargaining_term",
      ],
    };
  }
  return {
    scopeClassification: "UNKNOWN_REVIEW",
    includeInPrimaryDashboard: false,
    directEmployerMatch: false,
    coveredWorkerRelation: "UNKNOWN",
    reasonCodes: [
      hasCompanyUnionPhrase
        ? "company_union_phrase_requires_direct_union_alias"
        : "direct_employment_relation_not_confirmed",
    ],
  };
}

function runScopeReviewAgent(title, company, unitMatches, config) {
  const scope = classifyEmploymentScope(title, company, unitMatches, config);
  return {
    ...scope,
    scopeReview: {
      agentId: config.scopeReviewAgent.id,
      ruleVersion: config.scopeReviewAgent.ruleVersion,
      executionOrder: config.scopeReviewAgent.executionOrder,
      publicScope: config.scopeReviewAgent.publicScope,
      quarantined: !scope.includeInPrimaryDashboard,
    },
  };
}

function classifyCompanyMatch(title, company, matchedDirectly, config) {
  const taxonomy = config.taxonomy;
  const unitMatches = company.bargainingUnits.filter(
    (unit) => matchingAliases(title, unit.aliases).length > 0,
  );
  let bargainingUnits;
  let bargainingUnitScope;
  let needsReview = !matchedDirectly;
  let reasonCode = matchedDirectly ? "company_alias" : "query_context_only";

  if (unitMatches.length > 0) {
    bargainingUnits = unitMatches.map((unit) => ({
      id: unit.id,
      name: unit.name,
      matchBasis: "title_alias",
    }));
    bargainingUnitScope = unitMatches.length === 1 ? "single" : "multiple";
    if (unitMatches.length > 1) {
      needsReview = true;
      reasonCode = "multiple_units_in_title";
    }
  } else if (company.bargainingUnits.length === 1) {
    const unit = company.bargainingUnits[0];
    bargainingUnits = [
      {
        id: unit.id,
        name: unit.name,
        matchBasis: "single_configured_unit",
      },
    ];
    bargainingUnitScope = "inferred_single";
  } else if (defaultsToPublicRecordUnit(title, company)) {
    // 복수노조 법인이라도 공개 기록은 법인당 한 교섭 테이블(교섭대표노조·공동교섭단)만
    // 추적한다. "포스코 노사 교섭 재개"처럼 단위를 밝히지 않은 제목은 그 테이블 이야기다.
    // 이것까지 검토 대기로 두면 복수노조 10개 법인은 제목에 정식 노조명이 나오지 않는 한
    // 영영 갱신되지 않는다. 실제로 2026-09 포스코 첫 파업·SK하이닉스 수정 잠정합의가
    // 이 분기에서 전부 막혔다. 다른 단위를 가리키는 말(사무직·조종사 등)이 있으면 넘기지 않는다.
    bargainingUnits = company.bargainingUnits
      .filter((unit) => company.publicRecordUnitIds.includes(unit.id))
      .map((unit) => ({
        id: unit.id,
        name: unit.name,
        matchBasis: "public_record_unit_default",
      }));
    bargainingUnitScope = "public_record_default";
  } else {
    bargainingUnits = [];
    bargainingUnitScope = "unspecified";
    needsReview = true;
    reasonCode = "multiple_units_unspecified";
  }

  const explicitRepresentation = firstParallelState(
    title,
    taxonomy.statusFramework.parallelStates.representation,
  );
  const representationState =
    explicitRepresentation ?? representationFromScope(bargainingUnitScope);
  representationState.eventStateCode =
    taxonomy.statusFramework.frameworkEventStateCodes[
      representationState.eventState
    ];
  if (representationState.eventState === "disputed") needsReview = true;
  const employmentScope = runScopeReviewAgent(
    title,
    company,
    unitMatches,
    config,
  );
  if (
    new Set(["UNKNOWN_REVIEW", "MIXED_NEEDS_SPLIT"]).has(
      employmentScope.scopeClassification,
    )
  ) {
    needsReview = true;
  }
  const unionProfiles = bargainingUnits.map((unit) => ({
    bargainingUnitId: unit.id,
    bargainingUnitName: unit.name,
    memberCount: null,
    electionIssues: [],
    majorityUnion: {
      status: "UNKNOWN",
      numerator: null,
      denominator: null,
      calculationBasis: null,
      evidenceDate: null,
      evidenceUrl: null,
    },
    representativeBargainingUnion: { status: "UNKNOWN" },
    directEmploymentUnionizationRate: { value: null },
    verifiedAt: null,
    needsReview: true,
  }));

  // 공개 기록이 추적하는 교섭 테이블의 기사인지. 대한항공 조종사노조처럼 같은 법인의
  // 다른 교섭단위 기사는 직영이지만, 대한항공 노동조합의 기록을 바꾸면 안 된다.
  const tracksPublicRecordUnit = Array.isArray(company.publicRecordUnitIds)
    ? bargainingUnits.some((unit) => company.publicRecordUnitIds.includes(unit.id))
    : bargainingUnits.length > 0;

  return {
    companyId: company.id,
    companyName: company.name,
    matchBasis: matchedDirectly ? "title_alias" : "query_context",
    confidence: matchedDirectly ? 0.94 : 0.56,
    bargainingUnits,
    bargainingUnitScope,
    representationState,
    unionProfiles,
    ...employmentScope,
    tracksPublicRecordUnit,
    needsReview,
    reasonCode,
  };
}

// 제목에 이 말이 있으면 공개 기록 테이블이 아닌 다른 노조 이야기일 수 있다.
const OTHER_UNIT_HINTS = ["사무직", "조종사", "소수노조", "제2노조", "제3노조", "통합노조", "노사협의회"];

function defaultsToPublicRecordUnit(title, company) {
  const recordUnitIds = company.publicRecordUnitIds;
  if (!Array.isArray(recordUnitIds) || recordUnitIds.length === 0) return false;
  const hasOtherUnits = company.bargainingUnits.some(
    (unit) => unit.id !== "works-council" && !recordUnitIds.includes(unit.id),
  );
  if (!hasOtherUnits) return true;
  const comparableTitle = comparableText(title);
  return !OTHER_UNIT_HINTS.some((hint) => comparableTitle.includes(comparableText(hint)));
}

function freshnessFor(publishedAt, now, policy) {
  const ageDays = Math.max(0, (now.getTime() - Date.parse(publishedAt)) / DAY_IN_MILLISECONDS);
  const score = 0.5 ** (ageDays / policy.freshnessHalfLifeDays);
  let band = "archive";
  if (ageDays <= 7) band = "very_recent";
  else if (ageDays <= 30) band = "recent";
  else if (ageDays <= policy.freshnessReviewDays) band = "aging";
  return {
    score: Number(score.toFixed(4)),
    ageDays: Number(ageDays.toFixed(1)),
    band,
  };
}

function extractPercentage(title, patterns) {
  for (const pattern of patterns) {
    const match = title.match(new RegExp(pattern, "iu"));
    if (!match) continue;
    const value = Number.parseFloat(match[1]);
    if (Number.isFinite(value) && value >= 0 && value <= 100) return value;
  }
  return null;
}

function extractVoteData(title, parallelStates) {
  if (!matchesPattern(title, "찬반투표|투표율|찬성률")) return null;
  const agreementVoteCodes = new Set([
    "RATIFICATION_SCHEDULED",
    "RATIFICATION_IN_PROGRESS",
    "RATIFIED",
    "RATIFICATION_REJECTED",
  ]);
  const isAgreementVote =
    agreementVoteCodes.has(parallelStates.agreement.code) ||
    matchesPattern(title, "잠정\\s*합의안?|임단협\\s*합의안?");
  let result = "REPORTED";
  if (
    parallelStates.dispute.code === "STRIKE_VOTE_SCHEDULED" ||
    parallelStates.agreement.code === "RATIFICATION_SCHEDULED"
  ) {
    result = "SCHEDULED";
  } else if (parallelStates.agreement.code === "RATIFICATION_IN_PROGRESS") {
    result = "IN_PROGRESS";
  } else if (
    parallelStates.dispute.code === "STRIKE_VOTE_PASSED" ||
    parallelStates.agreement.code === "RATIFIED"
  ) {
    result = "PASSED";
  } else if (parallelStates.agreement.code === "RATIFICATION_REJECTED") {
    result = "REJECTED";
  } else if (matchesPattern(title, "찬반투표.{0,40}(?:부결|반대\\s*우세)")) {
    result = "REJECTED";
  } else if (matchesPattern(title, "찬반투표.{0,40}(?:가결|찬성)")) {
    result = "PASSED";
  }

  return {
    voteType: isAgreementVote ? "RATIFICATION" : "STRIKE_ACTION",
    result,
    turnoutRate: extractPercentage(title, [
      "투표율\\s*(?:은|이|:)?\\s*(\\d+(?:\\.\\d+)?)\\s*%",
      "(\\d+(?:\\.\\d+)?)\\s*%.{0,5}투표율",
    ]),
    approvalRate: extractPercentage(title, [
      "찬성률\\s*(?:은|이|:)?\\s*(\\d+(?:\\.\\d+)?)\\s*%",
      "(\\d+(?:\\.\\d+)?)\\s*%.{0,5}찬성",
    ]),
    legalConclusionInferred: false,
    factBasis: "title_only",
  };
}

function deriveAgreementType(title) {
  const integrated = matchesPattern(
    title,
    "임단협|임금.{0,4}(?:및|·|\\+).{0,4}단체|단체.{0,4}(?:및|·|\\+).{0,4}임금",
  );
  const wage = matchesPattern(title, "임금\\s*(?:협상|교섭|협약|인상)");
  const collective = matchesPattern(title, "단체\\s*(?:협약|교섭|협상)");
  if (integrated || (wage && collective)) return "INTEGRATED";
  if (wage) return "WAGE";
  if (collective) return "CBA";
  return null;
}

// 회사가 공표한 교섭 주기로 그 해가 단체교섭 해인지 답한다. 주기를 모르면 null을
// 돌려 제목 분류를 그대로 쓰게 한다.
function isCollectiveBargainingYear(cycle, bargainingYear) {
  const periodYears = cycle?.cba?.periodYears;
  const anchorYear = cycle?.cba?.anchorYear;
  if (
    !Number.isInteger(periodYears) ||
    periodYears < 1 ||
    !Number.isInteger(anchorYear) ||
    !Number.isInteger(bargainingYear)
  ) {
    return null;
  }
  return (bargainingYear - anchorYear) % periodYears === 0;
}

// 제목 분류를 회사의 공표 주기와 대조한다. 다수 매체가 임금교섭 해에도 제목에
// '임단협'을 관용적으로 쓰기 때문에, 제목만 보면 임금협상 해가 통합 임단협으로
// 뒤집힌다. 포스코 2026년이 그렇게 INTEGRATED로 잘못 들어갔다.
//
// 주기가 등록된 회사는 주기를 신뢰한다. 회사가 직접 공표한 근거인 반면 제목의
// '임단협'은 관용 표현이라 근거로 약하다. 다만 실제로 그 해만 교섭 구조가 달라졌을
// 수도 있으므로 뒤집을 때는 needsReview를 세워 사람이 보게 남긴다.
function resolveAgreementType(title, cycle, bargainingYear) {
  const derived = deriveAgreementType(title);
  const cbaYear = isCollectiveBargainingYear(cycle, bargainingYear);
  if (cbaYear === null) {
    return {
      code: derived,
      factBasis: derived ? "title_keyword" : "unverified",
      needsReview: !derived,
      cycleConflict: null,
    };
  }
  const expected = cbaYear ? "INTEGRATED" : "WAGE";
  if (derived === null) {
    return {
      code: expected,
      factBasis: "company_cycle",
      needsReview: false,
      cycleConflict: null,
    };
  }
  if (derived === expected) {
    return {
      code: expected,
      factBasis: "title_keyword_cycle_confirmed",
      needsReview: false,
      cycleConflict: null,
    };
  }
  return {
    code: expected,
    factBasis: "company_cycle_overrode_title",
    needsReview: true,
    cycleConflict: {
      titleDerived: derived,
      cycleExpected: expected,
      evidenceUrl: cycle?.evidenceUrl ?? null,
    },
  };
}

function deriveIssueSummary(title) {
  const issueDefinitions = [
    ["WAGE_BASE", "기본급·임금체계", "기본급|호봉|정기승급|임금체계"],
    ["WAGE_INCREASE", "임금 인상", "임금\\s*인상|인상률|정액\\s*인상|정률\\s*인상"],
    ["VARIABLE_PAY_PERFORMANCE", "성과·변동급", "성과급|격려금|이익배분|인센티브"],
    ["ALLOWANCE", "수당", "수당|상여금"],
    ["WORKTIME_SHIFT", "근로시간·교대", "근로시간|노동시간|교대제|주4일|주\\s*4.5일"],
    ["EMPLOYMENT_SECURITY", "고용안정", "고용안정|정년|구조조정|해고|전환배치"],
    ["SAFETY", "산업안전", "산업안전|안전보건|중대재해"],
    ["WELFARE", "복지", "복지|휴가|주거|통근"],
    ["WORK_RULES", "인사·취업규칙", "인사|평가|징계|취업규칙"],
    ["UNION_RIGHTS", "노조활동", "노조활동|전임자|타임오프|조합비"],
    ["SUBCONTRACTING", "외주·하청", "외주|하청|협력업체|간접고용"],
  ];
  return issueDefinitions
    .filter(([, , pattern]) => matchesPattern(title, pattern))
    .map(([code, label]) => ({ code, label, factBasis: "title_keyword" }));
}

function deriveArticleAnnotations(
  record,
  frameworkClassification,
  bargainingYear,
  bargainingCycle,
) {
  const agreementType = resolveAgreementType(
    record.title,
    bargainingCycle,
    bargainingYear,
  );
  const issueSummary = deriveIssueSummary(record.title);
  const isImpasse =
    frameworkClassification.statusCode === "S4" ||
    new Set([
      "IMPASSE_REPORTED",
      "MEDIATION_REQUESTED",
      "MEDIATION_ACTIVE",
      "MEDIATION_UNRESOLVED",
    ]).has(frameworkClassification.parallelStates.dispute.code);
  const agreementCode = frameworkClassification.parallelStates.agreement.code;
  const isRatification = new Set([
    "RATIFICATION_SCHEDULED",
    "RATIFICATION_IN_PROGRESS",
    "RATIFIED",
    "RATIFICATION_REJECTED",
  ]).has(agreementCode);

  const impasseReason = isImpasse
    ? {
        issueCodes: issueSummary.map((issue) => issue.code),
        summary:
          issueSummary.length > 0
            ? `${issueSummary.map((issue) => issue.label).join(", ")} 관련 가능성`
            : null,
        causalLinkConfirmed: false,
        factBasis: "title_keywords_only",
        needsReview: true,
      }
    : null;
  const ratification = isRatification
    ? {
        proposalChangeSummary: {
          summary: null,
          comparisonBasis: "previous_or_existing_agreement_not_available",
          needsReview: true,
        },
      }
    : null;
  // 협약유형은 화면 필터용 메타데이터다. 제목만으로 임금협상·통합 임단협을 구분하지
  // 못하는 것과, 이 기사가 단계를 바꿀 근거가 되는지는 별개 문제다. 시드에는 이미
  // 사람이 검증한 협약유형이 있고 반영 단계가 그 값을 유지하므로, 협약유형 미확인으로
  // 단계 갱신까지 막지 않는다. 미확인 사실은 agreementType.needsReview로 남는다.
  //
  // 다만 주기 대조가 제목을 뒤집은 경우는 예외로 올린다. 협약유형을 못 읽은 것과
  // 달리 이때는 수집기가 원문 표현을 적극적으로 덮어쓴 것이라, 주기 등록이 틀렸는지
  // 그 해만 교섭 구조가 달랐는지 사람이 판단해야 한다.
  const needsReview =
    !record.originalUrl ||
    Boolean(impasseReason?.needsReview) ||
    Boolean(ratification?.proposalChangeSummary.needsReview) ||
    Boolean(agreementType.cycleConflict);

  // 근거 등급은 실제 검증 상태를 따라간다. NAVER가 직접 준 원문이거나, Google News
  // 링크를 발행사 주소로 되돌린 뒤 페이지 도달·제목 일치까지 확인한 경우가 더 강한
  // 근거다. 이전에는 이 셋을 상수로 박아 두어, 원문까지 확인한 기사도 미확인 기사와
  // 같은 등급으로 기록됐다.
  const publisherVerified = Boolean(
    record.originalUrl &&
      (record.collectionSources?.includes("naver") ||
        record.sourceVerification?.status === RESOLUTION_STATUS.verified),
  );

  return {
    agreementType: {
      code: agreementType.code,
      bargainingYear,
      bargainingYearScope: "current_year",
      factBasis: agreementType.factBasis,
      needsReview: agreementType.needsReview,
      cycleConflict: agreementType.cycleConflict,
    },
    issueSummary,
    impasseReason,
    ratification,
    originalUrlStatus: record.originalUrl
      ? publisherVerified
        ? "PUBLISHER_VERIFIED"
        : "DIRECT"
      : "AGGREGATOR_ONLY",
    sourceTier: publisherVerified ? "B" : "C",
    factStatus: publisherVerified ? "TITLE_BASIS_SOURCE_VERIFIED" : "INFERENCE",
    needsReview,
  };
}

function classifyArticle(
  record,
  config,
  now,
  bargainingYear = currentKstYear(now),
  targetCompanyId = null,
) {
  const originCompanyIds = new Set(record.originCompanyIds);
  const directCompanyIds = new Set(
    config.companies
      .filter((company) => matchingAliases(record.title, employerAliases(company)).length > 0)
      .map((company) => company.id),
  );
  // 검색어 맥락은 제목에 법인이 없을 때만 쓴다. 같은 기사가 여러 법인의 검색 결과에
  // 함께 걸리면 URL 중복 제거가 검색 법인을 합치는데, 그러면 "포스코 노사 교섭 재개"가
  // 두산에너빌리티 검색에서도 나왔다는 이유만으로 복수 법인 기사가 되어 반영이 막혔다.
  const matchedCompanyIds = targetCompanyId
    ? new Set([targetCompanyId])
    : directCompanyIds.size > 0 ? directCompanyIds : originCompanyIds;
  const companies = config.companies
    .filter((company) => matchedCompanyIds.has(company.id))
    .map((company) =>
      classifyCompanyMatch(
        record.title,
        { ...company, aliases: employerAliases(company) },
        directCompanyIds.has(company.id),
        config,
      ),
    );

  const targetCompany = companies.length === 1
    ? config.companies.find((company) => company.id === companies[0].companyId)
    : null;
  const headline = employerHeadline(record.title, targetCompany, config.companies);
  const evidenceTitle = headline.text;
  const localStage = classifyStage(evidenceTitle, config.taxonomy);
  const titleTopic = agreementOutcome(evidenceTitle) ?? delayedTopic(evidenceTitle);
  const needsLocalBody = !["tentative_rejected", "rejected_then_action_resumed", "bargaining_resumed"].includes(localStage.eventType) &&
    !["tentative_agreement"].includes(localStage.stage.code) &&
    (headline.multipleEmployers || needsBodyEvidence(evidenceTitle) || /타결|가결|조인|인준|최종\s*합의/u.test(evidenceTitle));
  const bodyTopic = needsLocalBody
    ? employerBodyEvidence(record.articleBody, targetCompany, config.companies)
    : null;
  const subjectEvidence = bodyTopic?.status === "S7" || !titleTopic
    ? bodyTopic
    : { ...titleTopic, basis: "title_subject_predicate" };
  const resolvedEvidenceTitle = subjectEvidence?.text ?? evidenceTitle;
  const stageClassification = classifyStage(resolvedEvidenceTitle, config.taxonomy);
  if (subjectEvidence) {
    const stage = config.taxonomy.stages.find((entry) => entry.code === subjectEvidence.stage);
    Object.assign(stageClassification, {
      stage: { code: stage.code, label: stage.label },
      suggestedStage: null,
      eventType: "stage_update",
      transitionHint: "evaluate_by_date",
      confidence: 0.8,
      needsReview: false,
      reasonCodes: ["subject_predicate_evidence"],
    });
  }
  if (evidenceTitle !== record.title) {
    stageClassification.reasonCodes.push("company_clause_evidence");
  }
  if (["tentative_rejected", "rejected_then_action_resumed"].includes(stageClassification.eventType) && confirmedAgreementRejection(resolvedEvidenceTitle)) {
    stageClassification.needsReview = false;
    stageClassification.reasonCodes.push("confirmed_agreement_rejection");
  }
  // Body evidence also supplies the employment context for this same employer.
  // Re-run the existing scope rules; do not bypass subcontractor/unit exclusions.
  if (subjectEvidence?.basis === "publisher_body_subject_predicate" && targetCompany) {
    const scopeText = `${targetCompany.name} ${bodyTopic.text} ${bodyTopic.scopeContext}`;
    companies[0] = classifyCompanyMatch(scopeText, targetCompany, true, config);
  }
  const derivedFrameworkClassification = deriveFrameworkClassification(
    resolvedEvidenceTitle,
    stageClassification,
    companies,
    config.taxonomy,
  );
  if (subjectEvidence) {
    const state = frameworkStateDefinition(config.taxonomy.statusFramework, subjectEvidence.status);
    Object.assign(derivedFrameworkClassification, {
      statusCode: state.code, statusName: state.name, statusLabel: state.label,
      statusBasis: "subject_predicate_evidence", retainMainState: subjectEvidence.topic === "signature",
      eventState: "occurred", eventStateCode: "OCCURRED", needsReview: false,
    });
    if (["signature","ratification"].includes(subjectEvidence.topic)) {
      derivedFrameworkClassification.parallelStates.agreement = {code: subjectEvidence.topic === "signature" ? "SIGNING_PENDING" : "RATIFICATION_SCHEDULED",label:subjectEvidence.topic === "signature" ? "협약 서명 지연 · 가결 여부 별도 확인" : "합의안 승인 절차 지연",eventState:"planned",eventStateCode:"PLANNED"};
    }
    if (["S6", "S7"].includes(subjectEvidence.status)) {
      derivedFrameworkClassification.parallelStates.agreement = {
        code: subjectEvidence.status === "S7" ? "SIGNED" : "RATIFIED", label: subjectEvidence.status === "S7" ? "서명 완료" : "잠정합의안 가결", eventState: "occurred", eventStateCode: "OCCURRED",
      };
    }
    if (["S1", "S2", "S3"].includes(subjectEvidence.status)) {
      derivedFrameworkClassification.parallelStates.agreement = {
        code: "NONE", label: "없음", eventState: "occurred", eventStateCode: "OCCURRED",
      };
    }
  }
  if (stageClassification.eventType === "bargaining_resumed" &&
      plannedBargainingResumption(resolvedEvidenceTitle, record.publishedAt)) {
    Object.assign(derivedFrameworkClassification, {
      eventState: "planned", eventStateCode: "PLANNED", retainMainState: true,
      statusBasis: "scheduled_bargaining_resumption",
    });
  }
  if (targetCompany?.publicRecordExcludedUnitPatterns?.some(pattern => new RegExp(pattern,"u").test(`${evidenceTitle} ${(record.articleBody??"").split(/\n+/).slice(0,2).join(" ")}`))) {
    companies[0].tracksPublicRecordUnit = false;
    companies[0].reasonCode = "different_bargaining_unit";
  }
  const primaryCompanyMatches = companies.filter(
    (company) => company.includeInPrimaryDashboard,
  );
  const includeInPrimaryDashboard = primaryCompanyMatches.length > 0;
  const scopeClassification = includeInPrimaryDashboard
    ? "PRIMARY_DIRECT_UNION"
    : companies.find(
        (company) => company.scopeClassification === "MIXED_NEEDS_SPLIT",
      )?.scopeClassification ??
      companies.find(
        (company) =>
          company.scopeClassification === "SUBCONTRACTOR_UNION_EXCLUDED",
      )?.scopeClassification ??
      companies.find(
        (company) => company.scopeClassification === "AFFILIATE_UNION_EXCLUDED",
      )?.scopeClassification ??
      "UNKNOWN_REVIEW";
  const unverifiedStatus = frameworkStateDefinition(
    config.taxonomy.statusFramework,
    "U",
  );
  const frameworkClassification = includeInPrimaryDashboard
    ? derivedFrameworkClassification
    : {
        ...derivedFrameworkClassification,
        statusCode: unverifiedStatus.code,
        statusName: unverifiedStatus.name,
        statusLabel: unverifiedStatus.label,
        retainMainState: true,
        statusBasis: "scope_excluded",
        parallelStates: {
          dispute: {
            code: "NONE",
            label: "원청 대시보드 집계 제외",
            eventState: "occurred",
            eventStateCode: "OCCURRED",
          },
          representation: {
            code: "MULTI_UNION",
            label: "원청 직접고용 관계 미확인",
            eventState: "disputed",
            eventStateCode: "DISPUTED",
          },
          agreement: {
            code: "NONE",
            label: "원청 대시보드 집계 제외",
            eventState: "occurred",
            eventStateCode: "OCCURRED",
          },
          agreementLifecycle: null,
        },
        needsReview: new Set(["UNKNOWN_REVIEW", "MIXED_NEEDS_SPLIT"]).has(
          scopeClassification,
        ),
      };
  const voteData = extractVoteData(
    resolvedEvidenceTitle,
    frameworkClassification.parallelStates,
  );
  // 교섭 주기는 회사마다 다르므로 대상 회사가 하나로 좁혀질 때만 적용한다. 한 기사가
  // 여러 회사를 걸치면 어느 쪽 주기를 써야 할지 알 수 없어 제목 분류에 맡긴다.
  //
  // 범위 판정과는 별개로 본다. 제목에 노조명이 없어 UNKNOWN_REVIEW로 남는 기사도
  // 원청 교섭을 다루는 것은 마찬가지라 회사 주기가 그대로 적용된다. 반면 하청·계열사
  // 노조로 격리된 기사는 원청 주기를 따르지 않으므로 제외한다.
  const cycleEligible = companies.filter(
    (company) =>
      company.scopeClassification !== "SUBCONTRACTOR_UNION_EXCLUDED" &&
      company.scopeClassification !== "AFFILIATE_UNION_EXCLUDED",
  );
  const bargainingCycle =
    cycleEligible.length === 1
      ? config.companies.find(
          (company) => company.id === cycleEligible[0].companyId,
        )?.bargainingCycle ?? null
      : null;
  const annotations = deriveArticleAnnotations(
    bodyTopic ? { ...record, title: resolvedEvidenceTitle } : record,
    frameworkClassification,
    bargainingYear,
    bargainingCycle,
  );
  const freshness = freshnessFor(record.publishedAt, now, config.collectionPolicy);
  const companyNeedsReview = companies.some((company) => company.needsReview);
  const multipleCompanies = companies.length > 1;
  const frameworkNeedsReview = new Set(["corrected", "disputed"]).has(
    frameworkClassification.eventState,
  ) || frameworkClassification.needsReview;
  const needsReview =
    stageClassification.needsReview ||
    companyNeedsReview ||
    multipleCompanies ||
    frameworkNeedsReview ||
    annotations.needsReview;
  // 원문 URL 근거는 두 경로 중 하나로만 확보한다. NAVER 검색 API가 직접 준 원문
  // 링크이거나, Google News RSS 링크를 발행사 주소로 되돌린 뒤 그 페이지가 살아
  // 있고 제목까지 일치하는 것을 확인한 경우다. 둘 다 아니면 공개 상태를 바꾸지 않는다.
  const resolvedByGoogle =
    record.sourceVerification?.status === RESOLUTION_STATUS.verified;
  const requiresSourceVerification =
    !record.originalUrl ||
    (!record.collectionSources.includes("naver") && !resolvedByGoogle);
  // 반영 여부는 주 단계 판단에 쓰이는 근거로만 가른다. 교착 사유의 인과관계, 인준안의
  // 전년 대비 변화, 협약유형 주기 충돌 같은 주석은 제목으로 확정할 수 없어 검토 표시가
  // 붙는데, 반영기는 협약유형을 포함해 그 주석을 시드에 쓰지 않는다. 그런데도 이것까지
  // 막으면 교착·조정(S4) 기사, 인준 투표 기사, "임단협"이라 부르는 포스코 임금교섭 기사는
  // 구조적으로 반영될 수 없었다(감사 로그 44회분에서 S4 자동 반영 0건). 주석의 검토
  // 표시는 그대로 남긴다.
  const statusGateNeedsReview =
    stageClassification.needsReview ||
    companyNeedsReview ||
    multipleCompanies ||
    frameworkNeedsReview ||
    !record.originalUrl;
  const tracksPublicRecordUnit = companies.every(
    (company) => company.tracksPublicRecordUnit !== false,
  );
  const eligibleForStatusAggregation =
    includeInPrimaryDashboard &&
    !requiresSourceVerification &&
    !statusGateNeedsReview &&
    tracksPublicRecordUnit;
  const companyConfidence = Math.min(
    ...companies.map((company) => company.confidence),
  );
  const confidence = Number(
    (stageClassification.confidence * 0.7 + companyConfidence * 0.3).toFixed(2),
  );
  const reasonCodes = [
    ...stageClassification.reasonCodes,
    ...new Set(companies.map((company) => company.reasonCode)),
  ];
  if (multipleCompanies) reasonCodes.push("multiple_companies");
  if (!tracksPublicRecordUnit) reasonCodes.push("different_bargaining_unit");
  if (frameworkClassification.retainMainState) {
    reasonCodes.push("retain_main_state");
  }
  if (!includeInPrimaryDashboard) reasonCodes.push("excluded_from_primary_scope");

  return {
    id: `news_${createHash("sha256")
      .update((record.url || normalizedTitleKey(record.title)) + (targetCompanyId ? `:${targetCompanyId}` : ""))
      .digest("hex")
      .slice(0, 16)}`,
    title: record.title,
    media: record.media,
    publishedAt: record.publishedAt,
    url: record.url,
    originalUrl: record.originalUrl,
    ...(record.sourceVerification
      ? { sourceVerification: record.sourceVerification }
      : {}),
    classification: {
      stage: stageClassification.stage,
      ...(stageClassification.suggestedStage
        ? { suggestedStage: stageClassification.suggestedStage }
        : {}),
      eventType: stageClassification.eventType,
      transitionHint: stageClassification.transitionHint,
      statusCode: frameworkClassification.statusCode,
      statusName: frameworkClassification.statusName,
      statusLabel: frameworkClassification.statusLabel,
      eventState: frameworkClassification.eventState,
      eventStateCode: frameworkClassification.eventStateCode,
      retainMainState: frameworkClassification.retainMainState,
      statusBasis: frameworkClassification.statusBasis,
      ...(targetCompany?.verifyUnitFromBody && record.articleBody ? {unitEvidence:(record.articleBody.split(/\n+/).slice(0,2).join(" ")).slice(0,600)} : {}),
      stageEvidence: {
        companyId: targetCompany?.id ?? null,
        text: subjectEvidence?.text ?? evidenceTitle,
        topic: subjectEvidence?.topic ?? null,
        ...(subjectEvidence?.scopeContext ? { scopeContext: subjectEvidence.scopeContext } : {}),
        basis: subjectEvidence?.basis ?? "title_signals",
      },
      scopeClassification,
      includeInPrimaryDashboard,
      eligibleForStatusAggregation,
      requiresSourceVerification,
      parallelStates: frameworkClassification.parallelStates,
      ...(voteData ? { voteData } : {}),
      annotations,
      confidence,
      needsReview,
      freshness,
      companies,
      ...(!includeInPrimaryDashboard
        ? {
            excludedAudit: {
              scopeClassification,
              companyScopes: companies.map((company) => ({
                companyId: company.companyId,
                scopeClassification: company.scopeClassification,
                coveredWorkerRelation: company.coveredWorkerRelation,
                reasonCodes: company.reasonCodes,
              })),
              derivedStatusCode: derivedFrameworkClassification.statusCode,
              excludedFromStatusIssuesAndMediaExposure: true,
            },
          }
        : {}),
      reasonCodes: [...new Set(reasonCodes)],
      collectionSources: record.collectionSources,
    },
  };
}

function classifyCompanyArticles(record, config, now, year) {
  const ids = config.companies.filter((company) =>
    matchingAliases(record.title, employerAliases(company)).length > 0,
  ).map((company) => company.id);
  return ids.length > 1
    ? ids.map((id) => classifyArticle(record, config, now, year, id))
    : [classifyArticle(record, config, now, year)];
}

function createCollectionStats() {
  return {
    totalQueries: 0,
    successfulQueries: 0,
    failedQueries: 0,
    naverQueries: 0,
    googleQueries: 0,
    fallbackQueries: 0,
    sourceFailures: 0,
    receivedItems: 0,
    discardedInvalid: 0,
    discardedOutsideTargetYear: 0,
    discardedIrrelevant: 0,
  };
}

/**
 * 공개 후보로 분류된 기사에 한해 Google News 링크를 발행사 원문 URL로 되돌린다.
 * 성공한 건만 record.originalUrl과 record.sourceVerification을 채우므로, 실패한
 * 후보는 재분류 없이 기존의 `requiresSourceVerification = true` 상태로 남는다.
 */
async function resolveOriginalUrls(preliminary, config, options) {
  const stats = {
    attempted: 0,
    verified: 0,
    failed: 0,
    skipped: 0,
    byStatus: {},
  };
  if (options.resolveOriginalUrls === false) {
    stats.skipped = preliminary.length;
    return stats;
  }

  // 예산 안에서 반영 가능성이 큰 기사부터 되돌린다. 전에는 설정의 법인 순서대로 잘려서,
  // 뒤쪽 법인의 오늘자 단계 기사가 앞쪽 법인의 몇 달 전 기사에 예산을 뺏겼다.
  const pending = preliminary
    .filter(
      ({ record, classification }) =>
        (classification.classification.includeInPrimaryDashboard ||
          classification.classification.companies.length > 0) &&
        !record.originalUrl &&
        typeof record.url === "string",
    )
    .sort((left, right) => {
      const leftHasStage = left.classification.classification.statusCode !== "U";
      const rightHasStage = right.classification.classification.statusCode !== "U";
      if (leftHasStage !== rightHasStage) return leftHasStage ? -1 : 1;
      return Date.parse(right.record.publishedAt) - Date.parse(left.record.publishedAt);
    });
  const limit = options.maxResolutions ?? config.collectionPolicy.maxUrlResolutions ?? 60;

  for (const entry of prioritizeFollowUps(pending, options.followUpTargets ?? [], limit)) {
    stats.attempted += 1;
    const verification = await resolveGoogleNewsUrl(entry.record.url, entry.record.title, {
      canonicalize: canonicalizeUrl,
      inferMedia,
    });
    stats.byStatus[verification.status] =
      (stats.byStatus[verification.status] ?? 0) + 1;

    if (verification.status === RESOLUTION_STATUS.verified) {
      entry.record.originalUrl = verification.originalUrl;
      const { articleBody, ...sourceVerification } = verification;
      entry.record.sourceVerification = sourceVerification;
      entry.record.articleBody = articleBody;
      stats.verified += 1;
    } else {
      // 되돌리기에 실패해도 감사 기록은 남긴다. 다만 originalUrl은 비워 두어
      // 상태 집계 후보로 올라가지 않게 한다.
      entry.record.sourceVerification = verification;
      stats.failed += 1;
    }
    if (options.verbose) {
      console.log(
        `[원문 확인] ${verification.status} ${verification.originalUrl ?? entry.record.url}`,
      );
    }
    await delay(config.collectionPolicy.requestDelayMs);
  }

  stats.skipped = Math.max(pending.length - stats.attempted, 0);
  return stats;
}

async function collectCandidates(config, options, year, now) {
  const credentials = naverCredentials(config);
  if (options.source === "naver" && !credentials) {
    throw new Error(
      "--source naver를 사용하려면 NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET이 필요합니다.",
    );
  }

  const primarySource =
    options.source === "google" || (options.source === "auto" && !credentials)
      ? "google"
      : "naver";
  const stats = createCollectionStats();
  const seed = await readJson(new URL("../data/current-2026-fact-seed.json", import.meta.url));
  options.followUpTargets = agreementFollowUps(seed.records.filter(r=>r.bargainingYear===year), kstDateKey(now));
  stats.agreementFollowUps = options.followUpTargets;
  const records = [];
  const targetStart = Date.parse(`${year}-01-01T00:00:00+09:00`);
  const targetEnd = Date.parse(`${year + 1}-01-01T00:00:00+09:00`);
  const maxItems = Math.min(
    options.maxPerQuery ?? config.collectionPolicy.maxItemsPerQuery,
    100,
  );

  if (options.source === "auto" && !credentials) {
    console.log("네이버 API 자격증명이 없어 Google News RSS를 사용합니다.");
  }

  for (const company of config.companies) {
    let companyCandidateCount = 0;
    for (const query of [...followUpQueries(company, options.followUpTargets.find(t=>t.companyId===company.id)), ...company.queries]) {
      stats.totalQueries += 1;
      let items = [];
      let querySucceeded = false;

      if (primarySource === "naver") {
        try {
          items = await fetchNaverNews(query, maxItems, config, credentials);
          stats.naverQueries += 1;
          querySucceeded = true;
        } catch (error) {
          stats.sourceFailures += 1;
          console.error(`[네이버 실패] ${company.name}: ${error.message}`);
          if (options.source === "auto") {
            try {
              items = await fetchGoogleNews(query, maxItems, year, config);
              stats.googleQueries += 1;
              stats.fallbackQueries += 1;
              querySucceeded = true;
            } catch (fallbackError) {
              stats.sourceFailures += 1;
              console.error(`[RSS 대체 실패] ${company.name}: ${fallbackError.message}`);
            }
          }
        }
      } else {
        try {
          items = await fetchGoogleNews(query, maxItems, year, config);
          stats.googleQueries += 1;
          querySucceeded = true;
        } catch (error) {
          stats.sourceFailures += 1;
          console.error(`[Google RSS 실패] ${company.name}: ${error.message}`);
        }
      }

      if (querySucceeded) stats.successfulQueries += 1;
      else stats.failedQueries += 1;
      stats.receivedItems += items.length;

      for (const item of items) {
        if (!item.title || !item.url || !item.publishedAt) {
          stats.discardedInvalid += 1;
          continue;
        }
        const publishedTimestamp = Date.parse(item.publishedAt);
        if (publishedTimestamp < targetStart || publishedTimestamp >= targetEnd) {
          stats.discardedOutsideTargetYear += 1;
          continue;
        }
        if (!hasRelevantSignal(item.title, config)) {
          stats.discardedIrrelevant += 1;
          continue;
        }
        records.push({
          ...item,
          originCompanyIds: [company.id],
        });
        companyCandidateCount += 1;
      }

      if (options.verbose) {
        console.log(`${company.name}: '${query}' → ${items.length}건 수신`);
      }
      await delay(config.collectionPolicy.requestDelayMs);
    }
    console.log(`${company.name}: 분류 전 후보 ${companyCandidateCount}건`);
  }

  if (stats.successfulQueries === 0) {
    throw new Error(
      "모든 뉴스 쿼리가 실패했습니다. 기존 결과 파일은 변경하지 않습니다.",
    );
  }

  const urlDeduplicated = deduplicateBy(records, (record) => record.url);
  const titleDeduplicated = deduplicateBy(
    urlDeduplicated,
    (record) => normalizedTitleKey(record.title),
  );
  // 원문 URL 되돌리기는 네트워크 비용이 크므로, 먼저 분류해서 공개 후보로 남은
  // 기사에만 적용한다. 감사 격리 대상은 공개 상태를 바꾸지 않으므로 되돌리지 않는다.
  const preliminary = titleDeduplicated.map((record) => ({
    record,
    classification: classifyArticle(record, config, now, year),
  }));
  const resolutionStats = await resolveOriginalUrls(preliminary, config, options);
  if (options.resolveOriginalUrls !== false) {
    const pendingBodies = preliminary.filter(({ record }) =>
      record.originalUrl && !record.articleBody && (
        needsBodyEvidence(record.title) || /타결|가결|조인|인준/u.test(record.title) || config.companies.some(c=>c.verifyUnitFromBody && matchingAliases(record.title,employerAliases(c)).length) || config.companies.filter((company) =>
          matchingAliases(record.title, employerAliases(company)).length > 0).length > 1
      ),
    ).slice(0, options.maxResolutions ?? config.collectionPolicy.maxUrlResolutions ?? 60);
    for (const { record } of pendingBodies) {
      const page = await verifyPublisherPage(record.originalUrl, record.title);
      if (page.status === RESOLUTION_STATUS.verified) {
        record.articleBody = page.articleBody;
      }
    }
  }
  const historySeed = await readJson(new URL("../data/historical-fact-seed.json", import.meta.url));
  const historical = await collectHistoricalFollowUps({records:historicalWithUpdates(historySeed,seed),config,now,fetchNews:fetchGoogleNews,classify:classifyArticle});
  const official = await collectUnionFollowUps({config,now,classify:classifyArticle});
  stats.historicalFollowUps = historical.reviews;
  stats.officialFollowUps = official.reviews;
  const articles = preliminary
    .flatMap(({ record }) => classifyCompanyArticles(record, config, now, year))
    .concat(historical.articles,official.articles)
    .sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
  const scopeCounts = Object.fromEntries(
    config.scopePolicy.classifications.map((scope) => [scope, 0]),
  );
  for (const article of articles) {
    scopeCounts[article.classification.scopeClassification] += 1;
  }
  const companyScopeCounts = Object.fromEntries(
    config.scopePolicy.classifications.map((scope) => [scope, 0]),
  );
  for (const article of articles) {
    for (const company of article.classification.companies) {
      companyScopeCounts[company.scopeClassification] += 1;
    }
  }

  return {
    articles,
    stats: {
      ...stats,
      candidatesBeforeDeduplication: records.length,
      removedByUrlDeduplication: records.length - urlDeduplicated.length,
      removedByTitleDeduplication:
        urlDeduplicated.length - titleDeduplicated.length,
      finalCandidates: articles.length,
      urlResolution: resolutionStats,
      statusAggregationCandidates: articles.filter(
        (article) => article.classification.eligibleForStatusAggregation,
      ).length,
      primaryDashboardCandidates: articles.filter(
        (article) => article.classification.includeInPrimaryDashboard,
      ).length,
      excludedAuditCandidates: articles.filter(
        (article) => !article.classification.includeInPrimaryDashboard,
      ).length,
      scopeCounts,
      excludedCompanyMatches: Object.entries(companyScopeCounts)
        .filter(([scope]) => scope !== "PRIMARY_DIRECT_UNION")
        .reduce((total, [, count]) => total + count, 0),
      companyScopeCounts,
    },
    primarySource,
  };
}

function companyCoverage(config, articles) {
  return config.companies.map((company) => {
    const matchingArticles = articles.filter((article) =>
      article.classification.includeInPrimaryDashboard &&
      article.classification.companies.some(
        (match) =>
          match.companyId === company.id && match.includeInPrimaryDashboard,
      ),
    );
    const excludedAuditCount = articles.filter((article) =>
      article.classification.companies.some(
        (match) =>
          match.companyId === company.id && !match.includeInPrimaryDashboard,
      ),
    ).length;
    return {
      companyId: company.id,
      companyName: company.name,
      frequency: "daily",
      selection: company.selection,
      candidateCount: matchingArticles.length,
      excludedAuditCount,
      needsReviewCount: matchingArticles.filter(
        (article) => article.classification.needsReview,
      ).length,
      latestPublishedAt: matchingArticles[0]?.publishedAt ?? null,
    };
  });
}

function publicTaxonomy(config) {
  return {
    stages: config.taxonomy.stages.map(({ code, label, order }) => ({
      code,
      label,
      order,
    })),
    normalProgression: config.taxonomy.transitionPolicy.normalProgression,
    stateKey: config.taxonomy.transitionPolicy.stateKey,
    dateAloneDoesNotImplyProgression: true,
    statusFramework: {
      states: config.taxonomy.statusFramework.states,
      eventStates: config.taxonomy.statusFramework.eventStates,
      frameworkEventStateCodes:
        config.taxonomy.statusFramework.frameworkEventStateCodes,
      s4RequiresExplicitImpasseOrMediation: true,
      industrialActionRetainsMainStateWithoutS4Evidence: true,
    },
  };
}

function buildOutput(config, collection, options, year, now) {
  const kstDate = kstDateKey(now);
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    batch: {
      status: collection.stats.failedQueries > 0 ? "partial" : "complete",
      frequency: "daily",
      timezone: config.collectionPolicy.timezone,
      recommendedRunTime: config.collectionPolicy.recommendedRunTime,
      cron: config.collectionPolicy.cron,
      kstDate,
      targetYear: year,
      requestedSourceMode: options.source,
      primarySource: collection.primarySource,
      stats: collection.stats,
    },
    taxonomy: publicTaxonomy(config),
    scopePolicy: config.scopePolicy,
    scopeReviewAgent: config.scopeReviewAgent,
    metadataSchemas: config.metadataSchemas,
    companyCoverage: companyCoverage(config, collection.articles),
    articles: collection.articles,
  };
}

async function acquireLock(outputPath) {
  const lockPath = `${outputPath}.lock`;
  await mkdir(dirname(outputPath), { recursive: true });
  try {
    const handle = await open(lockPath, "wx");
    await handle.writeFile(
      `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`,
      "utf8",
    );
    return async () => {
      await handle.close();
      await unlink(lockPath).catch((error) => {
        if (error?.code !== "ENOENT") throw error;
      });
    };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const lockStats = await stat(lockPath);
    if (Date.now() - lockStats.mtimeMs > LOCK_STALE_AFTER_MILLISECONDS) {
      await unlink(lockPath);
      return acquireLock(outputPath);
    }
    throw new Error(
      `다른 수집 배치가 실행 중입니다. 잠금 파일: ${lockPath}`,
    );
  }
}

async function writeJsonAtomically(path, payload) {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await rename(temporaryPath, path);
  } catch (error) {
    await unlink(temporaryPath).catch(() => {});
    throw error;
  }
}

async function alreadyRanToday(outputPath, now) {
  const existing = await readJsonIfPresent(outputPath);
  return existing?.batch?.kstDate === kstDateKey(now);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(HELP_TEXT);
    return;
  }

  const now = new Date();
  const config = await readJson(options.configPath);
  validateConfiguration(config);
  const year = options.year ?? currentKstYear(now);

  if (
    !options.force &&
    !options.dryRun &&
    (await alreadyRanToday(options.outputPath, now))
  ) {
    console.log(
      `${kstDateKey(now)} KST 일일 배치가 이미 완료되었습니다. 재실행하려면 --force를 사용하세요.`,
    );
    return;
  }

  let releaseLock = null;
  try {
    if (!options.dryRun) {
      releaseLock = await acquireLock(options.outputPath);
      if (!options.force && (await alreadyRanToday(options.outputPath, now))) {
        console.log(`${kstDateKey(now)} KST 일일 배치가 이미 완료되었습니다.`);
        return;
      }
    }

    const collection = await collectCandidates(config, options, year, now);
    const output = buildOutput(config, collection, options, year, now);
    if (options.dryRun) {
      process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    } else {
      await writeJsonAtomically(options.outputPath, output);
      console.log(
        `완료: ${output.articles.length}건 → ${options.outputPath} (${output.batch.status})`,
      );
    }
  } finally {
    if (releaseLock) await releaseLock();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  main().catch((error) => {
    console.error(`뉴스 수집 실패: ${error.message}`);
    process.exitCode = 1;
  });
}

export { fetchGoogleNews, collectCandidates, classifyCompanyArticles, classifyArticle, classifyStage, validateConfiguration, matchingAliases };
