import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const runScript = promisify(execFile);
const APPLY_SCRIPT = fileURLToPath(
  new URL("../scripts/apply-daily-update.mjs", import.meta.url),
);

import {
  extractPageTitle,
  extractResolvedUrl,
  extractSignature,
  isGoogleNewsUrl,
  titleOverlapRatio,
} from "../scripts/resolve-google-news.mjs";
import {
  applyArticleToRecord,
  blocksSettledRecord,
  blocksStageDowngrade,
  selectCandidate,
  stageRanks,
} from "../scripts/apply-daily-update.mjs";
import { decideFactSource, latestEvidenceDate } from "../lib/fact-reconciliation.mjs";
import { classifyCompanyArticles, validateConfiguration } from "../scripts/collect-news.mjs";

/** 제목 하나를 실제 설정으로 분류한다. 원문 검증까지 통과한 기사로 취급한다. */
async function classifyTitle(
  title,
  companyId = "hyundai-motor",
  bargainingYear = 2026,
  articleBody = "",
  publishedAt = "2026-08-11T00:00:00.000Z",
) {
  const config = JSON.parse(
    await readFile(new URL("../data/source-config.json", import.meta.url), "utf8"),
  );
  validateConfiguration(config);
  const articles = classifyCompanyArticles(
    {
      title,
      articleBody,
      media: "검증 매체",
      publishedAt,
      url: "https://news.google.com/rss/articles/CBMiTEST",
      originalUrl: "https://example.com/original",
      collectionSources: ["naver"],
      originCompanyIds: [companyId],
    },
    config,
    new Date("2026-08-11T00:00:00.000Z"),
    bargainingYear,
  );
  return (articles.find((article) => article.classification.companies.some((company) =>
    company.companyId === companyId)) ?? articles[0]).classification;
}

function verifiedArticle(overrides = {}) {
  return {
    title: "현대자동차 2026년 임금협상 잠정합의",
    media: "연합뉴스",
    publishedAt: "2026-08-20T02:00:00.000Z",
    url: "https://news.google.com/rss/articles/CBMiTEST",
    originalUrl: "https://yna.co.kr/view/AKR20260820000000001",
    sourceVerification: { status: "RESOLVED_AND_REACHABLE" },
    classification: {
      statusCode: "S5",
      statusName: "잠정합의",
      statusLabel: "잠정합의",
      scopeClassification: "PRIMARY_DIRECT_UNION",
      includeInPrimaryDashboard: true,
      eligibleForStatusAggregation: true,
      requiresSourceVerification: false,
      retainMainState: false,
      confidence: 0.9,
      companies: [{ companyId: "hyundai-motor" }],
      annotations: { sourceTier: "C" },
      ...overrides.classification,
    },
    ...overrides,
  };
}

function seedRecord(overrides = {}) {
  return {
    recordId: "hyundai-motor-2026-wage",
    companyId: "hyundai-motor",
    companyLegalName: "현대자동차 주식회사",
    directEmployerId: "hyundai-motor",
    bargainingYear: 2026,
    agreementType: "WAGE",
    stage: "S4",
    eventDate: "2026-07-29",
    title: "현대자동차 2026년 임금협상 3차 부분파업",
    factSummary: "이전 요약",
    unionName: "전국금속노동조합 현대자동차지부",
    directEmploymentEvidence: "지속가능성보고서의 직접 고용인원 기준 근거",
    scopeEvidenceUrl: "https://org1.hyundai.com/report.pdf",
    sourceUrl: "https://mt.co.kr/previous",
    sourceName: "머니투데이",
    sourceTier: "B",
    confidence: 0.92,
    scopeClassification: "PRIMARY_DIRECT_UNION",
    coveredWorkerRelation: "DIRECT",
    includeInPrimaryDashboard: true,
    factualStatus: "VERIFIED_SOURCE",
    flowEvents: [
      {
        date: "2026-07-29",
        stage: "S4",
        label: "3차 부분파업 개시",
        summary: "이전 경과",
        sourceUrl: "https://mt.co.kr/previous",
      },
    ],
    ...overrides,
  };
}

test("google news 응답의 이중 이스케이프 URL을 잘리지 않게 되돌린다", () => {
  // 실제 batchexecute 응답 형태. `?idxno` 뒤가 \\u003d로 이스케이프되어 들어온다.
  const payload =
    ')]}\'\n\n[["wrb.fr","Fbv4je","[\\"garturlres\\",\\"https://www.eroun.net/news/articleView.html?idxno\\\\u003d85080\\",1]",null,null,null,"generic"]]';
  assert.equal(
    extractResolvedUrl(payload),
    "https://www.eroun.net/news/articleView.html?idxno=85080",
  );
});

test("경로만 있는 URL과 구글 자기 링크를 구분해 되돌린다", () => {
  const payload =
    '[["wrb.fr","Fbv4je","[\\"garturlres\\",\\"https://www.yna.co.kr/view/AKR20260724076600061\\",1]"]]';
  assert.equal(
    extractResolvedUrl(payload),
    "https://www.yna.co.kr/view/AKR20260724076600061",
  );
  assert.equal(extractResolvedUrl('["https://news.google.com/rss/articles/CBMi"]'), null);
});

test("기사 페이지 서명 세 값을 모두 읽지 못하면 되돌리기를 시도하지 않는다", () => {
  const complete =
    '<c-wiz data-n-a-id="CBMiVkFV" data-n-a-ts="1786367899" data-n-a-sg="AZta1JYt"></c-wiz>';
  assert.deepEqual(extractSignature(complete), {
    id: "CBMiVkFV",
    timestamp: 1786367899,
    signature: "AZta1JYt",
  });
  assert.equal(
    extractSignature('<c-wiz data-n-a-id="CBMiVkFV" data-n-a-ts="1786367899"></c-wiz>'),
    null,
  );
});

test("제목 겹침 비율로 다른 기사에 붙은 URL을 걸러낸다", () => {
  const feedTitle = "기아 노조, 찬성 82%로 파업 가결";
  assert.equal(
    titleOverlapRatio(feedTitle, "기아 노조, 찬성 82%로 파업 가결 | 연합뉴스"),
    1,
  );
  assert.ok(
    titleOverlapRatio(feedTitle, "가족 여행에 제격인 국내 봄 여행지 3곳 추천") < 0.4,
  );
  // 상투어만 겹치는 경우를 같은 기사로 보지 않는다.
  assert.ok(titleOverlapRatio("속보 뉴스 오늘 기아 파업 가결", "속보 뉴스 오늘") < 0.4);
});

test("빈 페이지에서는 제목을 만들어내지 않는다", () => {
  assert.equal(extractPageTitle("<html><body></body></html>"), "");
  assert.match(
    extractPageTitle('<meta property="og:title" content="기아 노조 파업 가결">'),
    /기아 노조 파업 가결/,
  );
  assert.equal(isGoogleNewsUrl("https://news.google.com/rss/articles/CBMi"), true);
  assert.equal(isGoogleNewsUrl("https://yna.co.kr/view/AKR1"), false);
});

test("원문 URL이 검증되지 않은 후보는 공개 반영 대상에서 제외한다", () => {
  assert.equal(selectCandidate(verifiedArticle()).ok, true);

  const unverified = verifiedArticle();
  unverified.classification.requiresSourceVerification = true;
  assert.deepEqual(selectCandidate(unverified), {
    ok: false,
    reason: "source_url_unverified",
  });

  const noOriginal = verifiedArticle({ originalUrl: null });
  assert.equal(selectCandidate(noOriginal).reason, "source_url_unverified");
});

test("하청·복수법인·단계 미확인 기사는 자동 반영하지 않는다", () => {
  const subcontractor = verifiedArticle();
  subcontractor.classification.includeInPrimaryDashboard = false;
  assert.equal(selectCandidate(subcontractor).reason, "scope_excluded");

  const mixedScope = verifiedArticle();
  mixedScope.classification.scopeClassification = "MIXED_NEEDS_SPLIT";
  assert.equal(selectCandidate(mixedScope).reason, "scope_not_primary_direct_union");

  const twoCompanies = verifiedArticle();
  twoCompanies.classification.companies = [
    { companyId: "hyundai-motor" },
    { companyId: "kia" },
  ];
  assert.equal(selectCandidate(twoCompanies).reason, "multiple_companies");

  const unknownStage = verifiedArticle();
  unknownStage.classification.statusCode = "U";
  assert.equal(selectCandidate(unknownStage).reason, "stage_unknown");

  // 파업 투표 보도처럼 기존 상태를 유지해야 하는 신호는 단계를 바꾸지 않는다.
  const retain = verifiedArticle();
  retain.classification.retainMainState = true;
  assert.equal(selectCandidate(retain).reason, "retain_main_state");
});

test("DART 공시 필터가 실제 서식명을 잡는다", async () => {
  const { isLaborDisclosure, toIsoDate, disclosureViewerUrl, matchCorpCodes } = await import(
    "../scripts/collect-dart-disclosures.mjs"
  );

  // 처음에는 파업·쟁의 같은 말을 찾았고 12개 법인 전부 0건이 나왔다. 공시 제목은 표준
  // 서식명이라 사건을 그대로 쓰지 않는다. 실제로 잡아야 하는 것은 이 서식들이다.
  assert.equal(isLaborDisclosure("생산중단"), true);
  assert.equal(isLaborDisclosure("풍문또는보도에대한해명(미확정)"), true);
  assert.equal(isLaborDisclosure("영업정지"), true);
  // 무관한 공시는 후보에 넣지 않는다.
  assert.equal(isLaborDisclosure("임원ㆍ주요주주특정증권등소유상황보고서"), false);
  assert.equal(isLaborDisclosure("현금ㆍ현물배당결정"), false);
  assert.equal(isLaborDisclosure(undefined), false);

  // 접수일자는 시드의 date 형식과 맞춰야 병합할 수 있다.
  assert.equal(toIsoDate("20260724"), "2026-07-24");
  assert.equal(toIsoDate("2026-07-24"), null);
  assert.match(disclosureViewerUrl("20260724000123"), /^https:\/\/dart\.fss\.or\.kr\/dsaf001\/main\.do\?rcpNo=/);

  // 법인 매칭은 종목코드를 먼저 본다. 못 찾은 법인은 조용히 버리지 않고 보고한다.
  const entries = [
    { corpCode: "00164742", corpName: "현대자동차", stockCode: "005380" },
    { corpCode: "00999999", corpName: "없는회사", stockCode: "" },
  ];
  const { matched, unmatched } = matchCorpCodes(
    [
      { id: "hyundai-motor", legalName: "현대자동차 주식회사" },
      { id: "nowhere", legalName: "존재하지않는 주식회사" },
    ],
    entries,
    { "hyundai-motor": "005380" },
  );
  assert.equal(matched.length, 1);
  assert.equal(matched[0].corpCode, "00164742");
  assert.deepEqual(unmatched.map((c) => c.slug), ["nowhere"]);
});

test("과거 교섭 경과는 근거를 갖춘 사건만 병합된다", async () => {
  const { mergeFlowEvents } = await import("../scripts/build-historical-seed.mjs");
  const records = [
    { recordId: "posco-2023-integrated", companyId: "posco", bargainingYear: 2023, stage: "S6" },
  ];
  const good = {
    events: [
      {
        recordId: "posco-2023-integrated",
        date: "2023-11-09",
        stage: "S6",
        label: "조합원 찬반투표 가결",
        summary: "포스코노동조합이 잠정합의안을 조합원 투표로 가결했다.",
        sourceUrl: "https://example.com/a",
      },
      {
        recordId: "posco-2023-integrated",
        date: "2023-09-20",
        stage: "S4",
        label: "중노위 조정 신청",
        summary: "포스코노동조합이 중앙노동위원회에 조정을 신청했다.",
        sourceUrl: "https://example.com/b",
      },
    ],
  };

  const merged = mergeFlowEvents(records, good);
  assert.equal(merged.coverage.recordsWithTimeline, 1);
  // 날짜 순으로 정렬되어야 경과를 읽을 수 있다.
  assert.deepEqual(
    merged.records[0].flowEvents.map((event) => event.date),
    ["2023-09-20", "2023-11-09"],
  );

  // 근거 URL이 없는 경과는 받지 않는다. 수정·조사 경로가 자동 수집보다 느슨해지면 안 된다.
  assert.throws(
    () => mergeFlowEvents(records, { events: [{ ...good.events[0], sourceUrl: undefined }] }),
    /근거 원문 URL이 없습니다/,
  );
  // 교섭연도보다 이른 사건은 다른 해의 교섭이다.
  assert.throws(
    () => mergeFlowEvents(records, { events: [{ ...good.events[0], date: "2022-05-01" }] }),
    /교섭연도 2023보다 이릅니다/,
  );
  // 이듬해로 넘어가는 사건은 이월이므로 허용한다.
  assert.equal(
    mergeFlowEvents(records, { events: [{ ...good.events[0], date: "2024-03-02" }] })
      .coverage.recordsWithTimeline,
    1,
  );
  // 알 수 없는 대상·단계는 조용히 버리지 않고 실패로 알린다.
  assert.throws(() => mergeFlowEvents(records, { events: [{ ...good.events[0], recordId: "nope" }] }), /해당하는 과거 기록이 없습니다/);
  assert.throws(() => mergeFlowEvents(records, { events: [{ ...good.events[0], stage: "S9" }] }), /허용되지 않습니다/);

  // 같은 사건이 두 번 들어오면 하나만 남는다.
  const duplicated = mergeFlowEvents(records, { events: [good.events[0], good.events[0]] });
  assert.equal(duplicated.records[0].flowEvents.length, 1);

  // 한 기사가 여러 사건을 보도하는 경우는 흔하다. 원문이 같아도 날짜·단계가 다르면 남긴다.
  const oneArticleManyEvents = mergeFlowEvents(records, {
    events: [
      { ...good.events[0], date: "2023-09-20", stage: "S4", label: "조정 신청", summary: "조정을 신청했다." },
      { ...good.events[0], date: "2023-11-01", stage: "S5", label: "잠정합의", summary: "잠정합의안을 도출했다." },
      { ...good.events[0], date: "2023-11-09", stage: "S6", label: "가결", summary: "조합원 투표로 가결했다." },
    ],
  });
  assert.equal(oneArticleManyEvents.records[0].flowEvents.length, 3);
});

test("조합원 가결만으로 최종 체결(S7)로 올리지 않는다", async () => {
  // 문서 원칙: S6→S7은 조합원 가결이 아니라 서명·조인·발효 근거가 필요하다.
  // 2026-08-11 후보의 한국GM 기사가 가결만으로 S7로 올라가고 있었다.
  const ratified = await classifyTitle(
    "‘부분파업’ 벌였던 한국GM 노조, 올해 임단협 가결...56.5% 찬성",
    "gm-korea",
  );
  assert.notEqual(ratified.statusCode, "S7");

  // 조인·서명이 확인되면 그때 S7이 된다.
  const signed = await classifyTitle("한국GM 노조, 2026년 임단협 조인식...협약 체결", "gm-korea");
  assert.equal(signed.statusCode, "S7");
});

test("파업 찬반투표를 인준 투표로 읽지 않는다", async () => {
  // 제목 뒤쪽의 "임단협" 때문에 S6(인준·서명 대기) 패턴에 걸리면, 파업으로 가는
  // 상황이 타결 직전으로 표시된다.
  const strikeVote = await classifyTitle("현대차 노조, 오늘 파업 찬반투표...임단협 갈등 고조");
  assert.notEqual(strikeVote.statusCode, "S6");

  // 잠정합의안 인준 투표는 그대로 S6이어야 한다.
  const ratificationVote = await classifyTitle("현대차 노조, 잠정합의안 가결...인준 완료");
  assert.equal(ratificationVote.statusCode, "S6");
});

test("명시적 근거 없이 단계를 뒤로 되돌리지 않는다", async () => {
  const framework = JSON.parse(
    await readFile(new URL("../data/negotiation-framework.json", import.meta.url), "utf8"),
  );
  const ranks = stageRanks(framework);
  const impasseRecord = seedRecord({ stage: "S4" });

  // 파업 기사에 "노사 교섭 계속"이 붙으면 본교섭(S3) 신호가 잡혀 단계가 내려간다.
  const downgrade = verifiedArticle({
    classification: { statusCode: "S3", statusBasis: "concurrent_main_stage_signal" },
  });
  assert.equal(blocksStageDowngrade(impasseRecord, downgrade, ranks), true);

  // 재교섭·부결처럼 예외 전이로 표시된 하강은 실제 사실이므로 허용한다.
  const reopened = verifiedArticle({
    classification: { statusCode: "S3", statusBasis: "exception_transition" },
  });
  assert.equal(blocksStageDowngrade(impasseRecord, reopened, ranks), false);

  // 전진하는 반영은 막지 않는다.
  const forward = verifiedArticle({
    classification: { statusCode: "S5", statusBasis: "stage_mapping" },
  });
  assert.equal(blocksStageDowngrade(impasseRecord, forward, ranks), false);
});

test("정식 지부명이 없어도 배제 신호가 없으면 직영으로 보되 근거 등급을 낮춘다", async () => {
  // 한국 노동 보도는 "현대차 노조"처럼 약칭만 쓴다. 이것까지 격리하면 실제 직영
  // 교섭 기사의 79%가 검토 대기로 빠진다(2026-08-11 실측).
  const colloquial = await classifyTitle(
    "두산에너빌리티 노조, 임단협 노동위 조정 신청",
    "doosan-enerbility",
  );
  assert.equal(colloquial.scopeClassification, "PRIMARY_DIRECT_UNION");
  const scope = colloquial.companies.find((company) => company.companyId === "doosan-enerbility");
  assert.equal(scope.scopeEvidenceTier, "COMPANY_UNION_PHRASE_NO_EXCLUSION_SIGNAL");

  // 하청 신호가 하나라도 있으면 이 완화가 적용되지 않는다.
  const subcontracted = await classifyTitle(
    "두산에너빌리티 사내하청 노조, 원청에 교섭 요구",
    "doosan-enerbility",
  );
  assert.equal(subcontracted.scopeClassification, "SUBCONTRACTOR_UNION_EXCLUDED");

  // 정식 지부명이 있으면 더 강한 근거로 기록된다.
  const configured = await classifyTitle("금속노조 현대자동차지부, 임금협상 교섭 재개");
  const configuredScope = configured.companies.find(
    (company) => company.companyId === "hyundai-motor",
  );
  assert.equal(configuredScope.scopeEvidenceTier, "CONFIGURED_UNION_ALIAS");
});

test("공개 레코드의 협약유형은 근거로 뒷받침된다", async () => {
  const { assessAgreementTypeEvidence } = await import("../scripts/build-current-2026-seed.mjs");

  // 협약유형은 회사 상세에서 보여 주는 정보이므로 필터에서 빠져도 근거 검증은 유지한다.
  // 아래 두 건은 근거가 유형을 특정하지 못하는 기존 부채다. 이 목록이 늘어나면
  // 실패해야 한다. 줄이려면 근거를 보강하거나 유형을 미확인으로 내려야 한다.
  const knownUnsupported = new Set([
    "hyundai-mobis|2026", // 근거가 "단체교섭"뿐이라 임금 포함 여부를 특정하지 못한다
    "sk-hynix|2024", // 근거가 "재교섭 잠정합의안 가결"뿐이다
  ]);

  const unsupported = [];
  for (const file of ["current-2026-fact-seed.json", "historical-fact-seed.json"]) {
    const seed = JSON.parse(
      await readFile(new URL(`../data/${file}`, import.meta.url), "utf8"),
    );
    for (const record of seed.records) {
      if (assessAgreementTypeEvidence(record).supported) continue;
      unsupported.push(`${record.companyId}|${record.bargainingYear}`);
    }
  }

  const unexpected = unsupported.filter((key) => !knownUnsupported.has(key));
  assert.deepEqual(
    unexpected,
    [],
    `협약유형이 근거로 뒷받침되지 않는 레코드가 새로 생겼다: ${unexpected.join(", ")}`,
  );

  // 근거가 보강돼 부채가 사라졌으면 위 목록에서도 지워야 한다.
  const resolved = [...knownUnsupported].filter((key) => !unsupported.includes(key));
  assert.deepEqual(resolved, [], `근거가 보강된 레코드는 예외 목록에서 지운다: ${resolved.join(", ")}`);
});

test("실제 보도 제목으로 직영·하청 판정을 고정한다", async () => {
  // 2026-08-11 수집분에서 뽑은 실제 제목이다. 범위 규칙을 손댈 때 이 표가 먼저 깨진다.
  const directCases = [
    ["현대제철, 임단협 마무리..노조 잠정합의안 가결", "hyundai-steel"],
    ["포스코 노사, 단체교섭 조정기간 연장...18일 최종 담판", "posco"],
    ["두산에너빌리티 노조, 임단협 노동위 조정 신청", "doosan-enerbility"],
    ["SK하이닉스 노조, 임단협서 주 4.5일제·정년연장 요구할 듯", "sk-hynix"],
    ["삼성전자 노조, 오늘부터 임단협 잠정합의안 투표", "samsung-electronics"],
  ];
  const excludedCases = [
    ["한화오션 하청 노조 파업권 확보...노란봉투법 시행 뒤 첫 사례", "hanwha-ocean"],
    ["“원청 나와라” 현대제철 하청 파업...노봉법 여파 본격화", "hyundai-steel"],
    ["한화오션 하청업체 노조, 원청 상대 파업권 확보...\"교섭 나서야\"", "hanwha-ocean"],
  ];

  for (const [title, companyId] of directCases) {
    const classification = await classifyTitle(title, companyId);
    assert.equal(
      classification.scopeClassification,
      "PRIMARY_DIRECT_UNION",
      `직영으로 판정해야 한다: ${title}`,
    );
  }
  for (const [title, companyId] of excludedCases) {
    const classification = await classifyTitle(title, companyId);
    assert.equal(
      classification.scopeClassification,
      "SUBCONTRACTOR_UNION_EXCLUDED",
      `하청으로 격리해야 한다: ${title}`,
    );
    assert.equal(classification.includeInPrimaryDashboard, false);
    assert.equal(classification.eligibleForStatusAggregation, false);
  }
});

test("제목의 '임단협' 관용 표현이 임금교섭 해를 통합 임단협으로 뒤집지 않는다", async () => {
  // 포스코는 매년 임금교섭, 2년 주기 단체교섭이라고 공표했고 2025년이 단체교섭 해였다.
  // 따라서 2026년은 임금교섭 해다. 그런데 매체마다 같은 사건을 '단체교섭', '임단협',
  // '임금교섭'으로 제각각 쓴다. 아래 세 제목은 모두 2026년 7월 결렬 보도다.
  for (const title of [
    "포스코 노사, 2026년 단체교섭 결렬…중노위 조정 돌입",
    "'57년 무분규' 갈림길 선 포스코...2026 임단협 교섭 결렬",
    "포스코 임금교섭 결국 결렬…노조, 중노위 조정 절차 예고",
  ]) {
    const { agreementType } = (await classifyTitle(title, "posco", 2026)).annotations;
    assert.equal(agreementType.code, "WAGE", `임금협상으로 봐야 한다: ${title}`);
  }

  // 주기가 단체교섭 해로 가리키면 같은 관용 표현이라도 통합으로 남는다.
  const cbaYear = await classifyTitle(
    "포스코 노사, 2025년 임단협 잠정합의안 도출",
    "posco",
    2025,
  );
  assert.equal(cbaYear.annotations.agreementType.code, "INTEGRATED");

  // 현대모비스는 매년 임금·복리후생을 함께 단체교섭한다. 제목이 '단체교섭'뿐이어도
  // 임금이 빠진 교섭이 아니다.
  const mobis = await classifyTitle(
    "현대모비스 2026년 단체교섭 5차 본교섭",
    "hyundai-mobis",
    2026,
  );
  assert.equal(mobis.annotations.agreementType.code, "INTEGRATED");

  // 주기를 뒤집었으면 사람이 보게 남긴다. 주기 등록이 틀렸을 수도 있기 때문이다.
  const overridden = await classifyTitle(
    "'57년 무분규' 갈림길 선 포스코...2026 임단협 교섭 결렬",
    "posco",
    2026,
  );
  assert.equal(
    overridden.annotations.agreementType.factBasis,
    "company_cycle_overrode_title",
  );
  assert.equal(overridden.annotations.agreementType.cycleConflict.titleDerived, "INTEGRATED");
  assert.equal(overridden.annotations.needsReview, true);

  // 주기를 등록하지 않은 회사는 종전대로 제목 분류를 따른다.
  const noCycle = await classifyTitle("기아 2026 임단협 타결", "kia", 2026);
  assert.equal(noCycle.annotations.agreementType.code, "INTEGRATED");
  assert.equal(noCycle.annotations.agreementType.factBasis, "title_keyword");
});

test("원문까지 확인된 기사는 미확인 기사와 같은 근거 등급으로 기록되지 않는다", async () => {
  const verified = await classifyTitle("현대차 노조, 임금협상 교섭 재개");
  assert.equal(verified.annotations.sourceTier, "B");
  assert.equal(verified.annotations.originalUrlStatus, "PUBLISHER_VERIFIED");
});

test("사람이 검증한 체결 기록을 제목 추론 기사로 되돌리지 않는다", () => {
  const settled = seedRecord({ stage: "S7", factualStatus: "VERIFIED_SOURCE" });
  assert.equal(blocksSettledRecord(settled, "S4"), true);
  assert.equal(blocksSettledRecord(settled, "S7"), false);

  // 자동 수집으로 올라간 체결 기록은 같은 등급끼리의 정정을 허용한다.
  const autoSettled = seedRecord({
    stage: "S7",
    factualStatus: "AUTO_COLLECTED_TITLE_BASIS",
  });
  assert.equal(blocksSettledRecord(autoSettled, "S4"), false);
  assert.equal(blocksSettledRecord(seedRecord({ stage: "S3" }), "S4"), false);
});

test("반영은 사건 정보만 바꾸고 원청 노조 범위 근거는 보존한다", () => {
  const record = seedRecord();
  const updated = applyArticleToRecord(record, verifiedArticle(), "2026-08-20");

  assert.equal(updated.stage, "S5");
  assert.equal(updated.eventDate, "2026-08-20");
  assert.equal(updated.sourceUrl, "https://yna.co.kr/view/AKR20260820000000001");
  assert.equal(updated.factualStatus, "AUTO_COLLECTED_TITLE_BASIS");

  // 기사 제목으로 추정할 수 없는 범위 근거는 그대로 유지한다.
  assert.equal(updated.unionName, record.unionName);
  assert.equal(updated.directEmploymentEvidence, record.directEmploymentEvidence);
  assert.equal(updated.scopeEvidenceUrl, record.scopeEvidenceUrl);
  assert.equal(updated.companyLegalName, record.companyLegalName);
  assert.equal(updated.scopeClassification, "PRIMARY_DIRECT_UNION");
  assert.equal(updated.coveredWorkerRelation, "DIRECT");

  // 기존 경과를 지우지 않고 시간순으로 덧붙인다.
  assert.equal(updated.flowEvents.length, 2);
  assert.equal(updated.flowEvents[0].date, "2026-07-29");
  assert.equal(updated.flowEvents[1].date, "2026-08-20");
  assert.match(updated.flowEvents[1].summary, /연합뉴스/);
});

test("같은 원문으로 두 번 반영해도 경과가 중복되지 않는다", () => {
  const once = applyArticleToRecord(seedRecord(), verifiedArticle(), "2026-08-20");
  const twice = applyArticleToRecord(once, verifiedArticle(), "2026-08-20");
  assert.equal(twice.flowEvents.length, 2);
});

test("자동 반영 경로가 기사 본문을 저장하지 않는다", () => {
  const article = verifiedArticle();
  const updated = applyArticleToRecord(seedRecord(), article, "2026-08-20");
  // 보존 대상은 제목·매체·링크와 계산된 분류뿐이다.
  const stored = `${updated.factSummary} ${updated.flowEvents.at(-1).summary}`;
  assert.match(stored, /연합뉴스/);
  assert.match(stored, /본문 인용 없음/);
  assert.ok(!("body" in updated));
  assert.ok(!("articleText" in updated));
});

test("새 사건이 확인되면 시드와 감사 로그가 함께 갱신된다", async () => {
  const workingDirectory = await mkdtemp(join(tmpdir(), "bargaining-apply-"));
  const candidatesPath = join(workingDirectory, "candidates.json");
  const seedPath = join(workingDirectory, "seed.json");
  const auditPath = join(workingDirectory, "audit.json");

  const staleArticle = verifiedArticle({
    title: "현대자동차 2026년 임금협상 교섭 재개",
    publishedAt: "2026-07-01T02:00:00.000Z",
    originalUrl: "https://yna.co.kr/view/AKR20260701000000001",
    classification: { ...verifiedArticle().classification, statusCode: "S3", statusLabel: "본교섭 진행" },
  });
  const subcontractorArticle = verifiedArticle({
    title: "현대자동차 하청 노조, 원청 상대 교섭 요구",
    publishedAt: "2026-08-25T02:00:00.000Z",
    originalUrl: "https://yna.co.kr/view/AKR20260825000000009",
    classification: {
      includeInPrimaryDashboard: false,
      scopeClassification: "SUBCONTRACTOR_UNION_EXCLUDED",
    },
  });

  await writeFile(
    candidatesPath,
    JSON.stringify({
      batch: { status: "complete", kstDate: "2026-08-21", primarySource: "google" },
      articles: [staleArticle, verifiedArticle(), subcontractorArticle],
    }),
  );
  await writeFile(
    seedPath,
    JSON.stringify({ schemaVersion: 1, asOf: "2026-08-10", records: [seedRecord()] }),
  );

  try {
    const { stdout } = await runScript("node", [
      APPLY_SCRIPT,
      "--candidates",
      candidatesPath,
      "--seed",
      seedPath,
      "--audit",
      auditPath,
    ]);
    assert.match(stdout, /반영 1건/);

    const seed = JSON.parse(await readFile(seedPath, "utf8"));
    const record = seed.records[0];
    assert.equal(record.stage, "S5");
    assert.equal(record.eventDate, "2026-08-20");
    // 기준일은 사건 발생일이 아니라 수집 실행일(KST)로 갱신된다.
    const todayInSeoul = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    assert.equal(seed.asOf, todayInSeoul);

    // 하청 기사는 원청 보드에 섞이지 않는다.
    assert.ok(
      !JSON.stringify(record).includes("AKR20260825000000009"),
      "하청 기사가 원청 기록에 반영되면 안 된다",
    );

    const audit = JSON.parse(await readFile(auditPath, "utf8"));
    assert.equal(audit.runs[0].appliedCount, 1);
    assert.equal(audit.runs[0].applied[0].previousStage, "S4");
    assert.equal(audit.runs[0].applied[0].nextStage, "S5");
    assert.equal(audit.runs[0].skippedReasonCounts.scope_excluded, 1);
    // 기록보다 오래된 기사는 반영하지 않고 사유를 남긴다.
    assert.equal(audit.runs[0].skippedReasonCounts.not_newer_than_recorded_event, 1);
  } finally {
    await rm(workingDirectory, { recursive: true, force: true });
  }
});

test("발사대가 조용해지면 수집이 도는 날에도 드러난다", async () => {
  const { evaluateFreshness } = await import("../scripts/check-collection-freshness.mjs");

  // 토큰이 만료되면 Cloudflare 쪽은 403으로 막히지만 GitHub cron이 그날 수집을
  // 대신 돌린다. 수집 지표만 보면 정상이라 이중화가 벗겨진 걸 아무도 모른다.
  const masked = evaluateFreshness({
    heartbeat: {
      lastRunKstDate: "2026-08-16",
      lastRunOutcome: "success",
      lastLauncher: "schedule",
      lastCloudflareLaunchKstDate: "2026-08-13",
    },
    todayKstDate: "2026-08-16",
  });
  assert.equal(masked.fresh, false);
  assert.match(masked.problems.join(" "), /발사대가 2026-08-13 이후/);

  // 하루 이틀은 GitHub cron이 먼저 떠서 가드에 걸렸을 수 있다. 그건 정상으로 둔다.
  const recent = evaluateFreshness({
    heartbeat: {
      lastRunKstDate: "2026-08-15",
      lastRunOutcome: "success",
      lastLauncher: "schedule",
      lastCloudflareLaunchKstDate: "2026-08-14",
    },
    todayKstDate: "2026-08-15",
  });
  assert.equal(recent.fresh, true);

  // 발사대를 붙이기 전의 흔적에는 기록이 없다. 도입 첫날부터 오경보를 내면 안 된다.
  const beforeLauncher = evaluateFreshness({
    heartbeat: { lastRunKstDate: "2026-08-13", lastRunOutcome: "success" },
    todayKstDate: "2026-08-13",
  });
  assert.equal(beforeLauncher.fresh, true);
});

test("GitHub schedule이 누락돼도 Cloudflare cron이 일일 수집을 깨운다", async () => {
  const [worker, viteConfig, workflow] = await Promise.all([
    readFile(new URL("../worker/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../vite.config.ts", import.meta.url), "utf8"),
    readFile(new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url), "utf8"),
  ]);

  // 발사대가 실제로 등록돼 있어야 한다. 21:20 UTC = 06:20 KST.
  assert.match(viteConfig, /triggers:\s*\{\s*crons:\s*\[\s*"20 21 \* \* \*"\s*\]/);
  assert.match(worker, /async scheduled\(/);

  // 깨우는 대상은 기존 일일 수집 워크플로다. 수집 로직을 워커로 옮기지 않는다.
  assert.match(worker, /actions\/workflows\/\$\{workflow\}\/dispatches/);
  assert.match(worker, /daily-bargaining-update\.yml/);
  assert.match(worker, /"x-github-api-version"/);

  // force를 넘기면 이미 수집한 날에도 다시 수집한다. 그 판단은 워크플로 가드 몫이다.
  assert.doesNotMatch(worker, /force:\s*true/);
  assert.match(workflow, /workflow_dispatch:/);

  // 토큰이 없을 때 예외로 죽으면 워커 전체가 영향을 받는다. 경고만 남기고 지나가야 한다.
  const guard = worker.slice(
    worker.indexOf("async function dispatchDailyCollection"),
    worker.indexOf("const worker = {"),
  );
  assert.match(guard, /if \(!env\.GITHUB_DISPATCH_TOKEN\)[\s\S]{0,400}?return;/);

  // GitHub cron은 이중화로 남긴다. 한쪽이 죽어도 다른 쪽이 깨운다.
  assert.match(workflow, /cron: "34 21 \* \* \*"/);
});

test("일일 자동화 워크플로가 KST 06:30 직후로 등록되어 있다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );
  // 21:34 UTC = 06:34 KST(다음 날). 정시·30분 경계는 스케줄러 부하가 몰려 피한다.
  assert.match(workflow, /cron:\s*["']34 21 \* \* \*["']/);
  assert.match(workflow, /collect-news\.mjs/);
  assert.match(workflow, /apply-daily-update\.mjs/);
  assert.match(workflow, /npm test/);
  // 비밀값은 이름으로만 참조하고 로그로 내보내지 않는다.
  assert.doesNotMatch(workflow, /NAVER_API_HUB_CLIENT_SECRET\s*:\s*["'][^$]/);
});

test("schedule 이벤트가 유실돼도 같은 날 예비 실행이 남아 있다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );
  // GitHub schedule은 보장이 없다. 하루 한 번만 걸면 그 한 번이 유실되면 끝이다.
  const crons = workflow.match(/cron:\s*["'][^"']+["']/g) ?? [];
  assert.ok(crons.length >= 2, `예비 스케줄이 필요하다 (현재 ${crons.length}개)`);

  // 예비 실행이 중복 수집·커밋을 만들지 않도록, 오늘 성공했으면 건너뛴다.
  assert.match(workflow, /needed=false/);
  assert.match(workflow, /steps\.guard\.outputs\.needed == 'true'/);
  // force 입력은 판단을 무시하고 다시 수집한다.
  assert.match(workflow, /inputs\.force[\s\S]{0,200}needed=true/);
});

test("수집이 멈추면 감시 워크플로가 실패로 드러낸다", async () => {
  const alarm = await readFile(
    new URL("../.github/workflows/collection-staleness-alarm.yml", import.meta.url),
    "utf8",
  );
  assert.match(alarm, /schedule/);
  assert.match(alarm, /check-collection-freshness\.mjs/);
  // 저장소 흔적만 보지 않고 공개 페이지까지 확인해 배포 중단도 잡는다.
  assert.match(alarm, /--live\s+https:\/\//);
  // 지연이면 메일을 보내고, 그와 별개로 워크플로도 실패시킨다.
  const mailStep = alarm.split('- name: 지연 알림 메일 발송')[1]?.split('- name: 판정 결과 반영')[0];
  assert.ok(mailStep, '지연 메일 단계가 있어야 함');
  assert.match(mailStep, /if: steps\.freshness\.outputs\.status != '0'/);
  assert.match(mailStep, /--mode staleness/);
  assert.match(alarm, /판정 결과 반영[\s\S]{0,200}exit 1/);
});

test("수집 결과 메일이 성공·실패 양쪽에서 발송된다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );
  // 메일이 안 오는 것 자체가 신호가 되어야 하므로 실패한 날에도 보낸다.
  assert.match(workflow, /수집 결과 메일 발송\s*\n\s*if: always\(\)/);
  assert.match(workflow, /mode=failure/);
  // 자격증명이 없으면 조용히 건너뛴다.
  assert.match(workflow, /-z "\$MAIL_SMTP_USER"/);
  // 메일 비밀값도 이름으로만 참조한다.
  assert.doesNotMatch(workflow, /MAIL_SMTP_PASSWORD\s*:\s*["'][^$]/);
  // 저장소 쓰기 권한이 있는 작업이라 서드파티 액션을 끌어들이지 않는다.
  assert.doesNotMatch(workflow, /uses:\s*(?!actions\/)[a-z0-9-]+\//i);
  // 메일 안의 승인 버튼을 만들 때도 서버 전용 DB 키와 관리 코드는 시크릿 이름으로만 받는다.
  assert.match(workflow, /SUPABASE_URL:\s*\$\{\{ secrets\.SUPABASE_URL \}\}/);
  assert.match(workflow, /DASHBOARD_ADMIN_CODE:\s*\$\{\{ secrets\.DASHBOARD_ADMIN_CODE \}\}/);
});

test("메일 본문이 감사 로그와 관리자 확인 요청을 사람이 읽을 형태로 요약한다", async () => {
  const { buildReport, encodeSubject, buildMimeMessage, buildHtmlReport, createSignedReviewUrl } = await import(
    "../scripts/build-daily-report.mjs"
  );

  const audit = {
    runs: [
      {
        consideredArticles: 306,
        appliedCount: 1,
        skippedCount: 305,
        primarySource: "google",
        applied: [
          {
            companyId: "hyundai-steel",
            companyLegalName: "현대제철 주식회사",
            previousStage: "S6",
            previousEventDate: "2026-08-01",
            nextStage: "S7",
            nextEventDate: "2026-08-11",
            sourceUrl: "https://example.com/article",
            sourceName: "매일노동뉴스",
            confidence: 0.91,
          },
        ],
        skippedReasonCounts: { scope_excluded: 256 },
      },
    ],
  };
  const batch = {
    stats: { totalQueries: 60, failedQueries: 0, receivedItems: 600, finalCandidates: 306 },
    articles: [
      { originalUrl: "https://example.com/article", title: "현대제철 임단협 조인식", media: "매일노동뉴스" },
    ],
  };

  const signedUrl = createSignedReviewUrl({
    siteUrl: "https://example.test/",
    secret: "test-secret",
    kind: "correction",
    id: "00000000-0000-4000-8000-000000000001",
    expires: 1_800_000_000,
  });
  const pendingReviews = [{ kind: "correction", label: "데이터 수정 · 현대제철 · 2026년", reviewUrl: signedUrl }];
  const report = buildReport({ audit, batch, todayKstDate: "2026-08-11", siteUrl: "https://example.test/", pendingReviews });
  assert.match(report.subject, /2026-08-11 수집 결과 · 반영 1건/);
  assert.match(report.text, /현대제철 주식회사/);
  assert.match(report.text, /S6 잠정합의안 가결 → S7 단체협약 체결/);
  // 감사 로그에 없는 제목은 후보 목록에서 찾아 붙인다.
  assert.match(report.text, /현대제철 임단협 조인식/);
  assert.match(report.text, /https:\/\/example\.com\/article/);
  assert.match(report.text, /관리자 확인 필요 \(1건\)/);
  assert.match(report.text, /\/admin\/review\?/);
  assert.match(signedUrl, /signature=[0-9a-f]{64}/);

  // 반영이 없는 날에도 "왜 안 바뀌었는지"를 알려준다.
  const quiet = buildReport({
    audit: { runs: [{ consideredArticles: 10, appliedCount: 0, skippedCount: 10, applied: [] }] },
    todayKstDate: "2026-08-11",
  });
  assert.match(quiet.text, /상태가 바뀐 교섭 없음/);

  // 실패한 날은 제목에서 바로 구분된다.
  assert.match(buildReport({ mode: "failure", todayKstDate: "2026-08-11" }).subject, /수집 실패/);

  // 지연 알림은 복구 명령을 함께 담는다.
  const staleness = buildReport({
    mode: "staleness",
    todayKstDate: "2026-08-11",
    heartbeat: { lastRunKstDate: "2026-08-08", lastRunOutcome: "success" },
    freshnessProblems: ["마지막 수집이 2026-08-08입니다."],
  });
  assert.match(staleness.subject, /수집 지연 감지/);
  assert.match(staleness.text, /force=true/);

  // 한국어 제목이 SMTP 경로에서 깨지지 않도록 인코딩한다.
  assert.match(encodeSubject("한글 제목"), /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
  const message = buildMimeMessage({
    from: "sender@example.com",
    to: "receiver@example.com",
    subject: "한글 제목",
    text: "본문",
    html: buildHtmlReport({ text: report.text, pendingReviews }),
    date: new Date("2026-08-11T00:00:00Z"),
  });
  assert.match(message, /^From: sender@example\.com\r\nTo: receiver@example\.com\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(message, /Content-Type: multipart\/alternative/);
  assert.match(message, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(message, /Content-Type: text\/html; charset=UTF-8/);
  // 기사 본문을 담지 않는 경계는 메일에서도 유지한다.
  assert.match(report.text, /기사 본문은 담지 않습니다/);
});

test("60일 자동 비활성화를 막는 실행 흔적이 항상 커밋된다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );
  // 수집·검증이 실패한 날에도 실행 흔적은 기록되고 커밋된다.
  assert.match(workflow, /실행 흔적 기록[\s\S]{0,80}if:\s*always\(\)/);
  assert.match(workflow, /변경 사항 커밋[\s\S]{0,80}if:\s*always\(\)/);
  assert.match(workflow, /git add data\/automation-heartbeat\.json/);
});

test("회귀 검증에 실패하면 사실 데이터를 커밋하지 않는다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );
  // 검증 실패 시 사실 파일을 되돌린 뒤 실행 흔적만 남긴다.
  assert.match(
    workflow,
    /steps\.verify\.outcome[^\n]*!=[^\n]*success[\s\S]{0,800}git checkout --/,
  );
  // 배포는 여전히 검증 통과가 전제다. 다만 그날의 데이터가 검증을 깨뜨렸을 때는,
  // 되돌린 상태를 다시 검증해 통과한 경우에 한해 실행 흔적만 내보낸다.
  assert.match(
    workflow,
    /steps\.verify\.outcome == 'success' \|\| steps\.verify_reverted\.outcome == 'success'/,
  );
  assert.doesNotMatch(workflow, /배포\n\s*if:[^\n]*\n[^\n]*steps\.verify\.outcome != 'success'/);
  // 화면이 마지막 수집 시각을 표시하므로, 흔적을 기록한 뒤 다시 빌드해서 배포한다.
  assert.match(workflow, /npm run build[\s\S]{0,200}npx wrangler deploy/);
  // 배포 자격증명이 없는 복제·포크에서는 데이터만 갱신하고 배포를 건너뛴다.
  assert.match(workflow, /if \[ -z "\$CLOUDFLARE_API_TOKEN" \]/);
  // 배포 토큰도 이름으로만 참조하고 로그로 내보내지 않는다.
  assert.doesNotMatch(workflow, /CLOUDFLARE_API_TOKEN\s*:\s*["'][^$]/);
});

test("실행 흔적 신선도 판정이 지연·실패·배포 중단을 구분한다", async () => {
  const { evaluateFreshness } = await import("../scripts/check-collection-freshness.mjs");

  const fresh = evaluateFreshness({
    heartbeat: { lastRunKstDate: "2026-08-11", lastRunOutcome: "success" },
    todayKstDate: "2026-08-11",
  });
  assert.equal(fresh.fresh, true);
  assert.deepEqual(fresh.problems, []);

  // 오늘 실행이 없으면 지연으로 잡는다. 이게 2026-08-11 아침에 놓친 상황이다.
  const stale = evaluateFreshness({
    heartbeat: { lastRunKstDate: "2026-08-09", lastRunOutcome: "success" },
    todayKstDate: "2026-08-11",
  });
  assert.equal(stale.fresh, false);
  assert.match(stale.problems.join(" "), /2일 지연/);

  // 실행은 됐지만 실패한 경우도 신선하지 않다.
  const failed = evaluateFreshness({
    heartbeat: { lastRunKstDate: "2026-08-11", lastRunOutcome: "failure" },
    todayKstDate: "2026-08-11",
  });
  assert.equal(failed.fresh, false);

  // 수집은 최신인데 공개 페이지에 그 날짜가 없으면 배포가 끊긴 것으로 구분한다.
  const notDeployed = evaluateFreshness({
    heartbeat: { lastRunKstDate: "2026-08-11", lastRunOutcome: "success" },
    todayKstDate: "2026-08-11",
    liveHtml: "<html>2026-08-09 기준</html>",
  });
  assert.equal(notDeployed.fresh, false);
  assert.match(notDeployed.problems.join(" "), /배포가 반영되지 않았을 수 있습니다/);

  // 한 번도 실행되지 않은 상태도 실패로 본다.
  assert.equal(evaluateFreshness({ heartbeat: {}, todayKstDate: "2026-08-11" }).fresh, false);
});

test("일일 갱신이 협약유형 근거를 지우지 않는다", async () => {
  const { applyArticleToRecord } = await import("../scripts/apply-daily-update.mjs");
  const { assessAgreementTypeEvidence } = await import("../scripts/build-current-2026-seed.mjs");

  // 2026-08-15 실제 사례. 임금협상 레코드에 진행 기사 제목이 붙으면서 "임금" 근거가
  // 사라졌고, 그 한 건이 협약유형 검증을 깨뜨려 그날 수집분 전체가 되돌려졌다.
  const record = {
    companyId: "hyundai-motor",
    bargainingYear: 2026,
    agreementType: "WAGE",
    stage: "S4",
    eventDate: "2026-07-29",
    title: "현대자동차 2026년 임금협상 3차 부분파업",
    factSummary: "임금협상 쟁점이 풀리지 않은 가운데 부분파업에 들어갔다고 보도됐다.",
    flowEvents: [],
  };
  assert.equal(assessAgreementTypeEvidence(record).supported, true);

  const article = {
    title: "현대차 노사, 한 달여 만에 교섭 재개…노조 18일 파업 일정 유보",
    media: "인더스트리뉴스",
    originalUrl: "https://industrynews.co.kr/news/articleView.html?idxno=84506",
    classification: {
      statusCode: "S3",
      statusLabel: "본교섭 진행",
      confidence: 0.7,
      annotations: { sourceTier: "C" },
    },
  };

  const updated = applyArticleToRecord(record, article, "2026-08-14");
  // 제목은 새 기사로 갈아탄다. 그래도 유형을 정한 문장은 남아 있어야 한다.
  assert.equal(updated.title, article.title);
  assert.doesNotMatch(updated.title, /임금/);
  assert.match(updated.agreementTypeEvidence, /임금협상/);
  assert.equal(assessAgreementTypeEvidence(updated).supported, true);

  // 두 번째 갱신에서도 처음 고정한 근거를 덮어쓰지 않는다.
  const again = applyArticleToRecord(
    updated,
    { ...article, title: "현대차 노사 교섭 이어가" },
    "2026-08-15",
  );
  assert.equal(again.agreementTypeEvidence, updated.agreementTypeEvidence);
  assert.equal(assessAgreementTypeEvidence(again).supported, true);
});

test("기준일과 수집 상태 문구를 화면·테스트가 같은 규칙으로 읽는다", async () => {
  const { resolveCurrentAsOf, describeCollectionLag } = await import(
    "../lib/collection-freshness.mjs"
  );

  // 수집이 성공한 날은 그날까지 사실이 확인된 것이므로 기준일이 올라간다.
  assert.equal(
    resolveCurrentAsOf({
      seedAsOf: "2026-08-10",
      heartbeat: { lastRunKstDate: "2026-08-14", lastRunOutcome: "success" },
    }),
    "2026-08-14",
  );

  // 검증에 막혀 되돌린 날은 공개 사실이 그대로이므로 기준일도 그대로다.
  assert.equal(
    resolveCurrentAsOf({
      seedAsOf: "2026-08-10",
      heartbeat: { lastRunKstDate: "2026-08-15", lastRunOutcome: "failure" },
    }),
    "2026-08-10",
  );

  // 사실이 실제로 반영된 날은 시드 기준일이 오늘로 올라간다. 그런데 실행 흔적은
  // 회귀 검증 뒤에 기록되므로, 검증 시점의 흔적은 아직 어제다. 그래서 이날만
  // 기준일이 흔적보다 하루 앞선다. 이 어긋남이 바닥글 검사를 깨뜨려 06:20 실행이
  // 그날 수집분을 되돌렸다. 어긋나는 것이 정상임을 여기에 박아 둔다.
  assert.equal(
    resolveCurrentAsOf({
      seedAsOf: "2026-09-06",
      heartbeat: { lastRunKstDate: "2026-09-05", lastRunOutcome: "success" },
    }),
    "2026-09-06",
  );

  assert.equal(
    describeCollectionLag({
      heartbeat: { lastRunKstDate: "2026-08-15", lastRunOutcome: "success" },
      todayKstDate: "2026-08-15",
    }).tone,
    "fresh",
  );

  const lagging = describeCollectionLag({
    heartbeat: { lastRunKstDate: "2026-08-14", lastRunOutcome: "success" },
    todayKstDate: "2026-08-15",
  });
  assert.equal(lagging.tone, "warn");
  assert.match(lagging.text, /1일 지연/);

  // 기사를 다 모으고 회귀 검증에 막힌 날을 "지연"으로 읽으면 사람이 수집기를 뒤진다.
  // 봐야 하는 것은 그날 되돌린 사실이므로 문구에서 구분한다.
  const blocked = describeCollectionLag({
    heartbeat: {
      lastRunKstDate: "2026-08-15",
      lastRunOutcome: "failure",
      collectOutcome: "success",
      verifyOutcome: "failure",
    },
    todayKstDate: "2026-08-15",
  });
  assert.equal(blocked.tone, "stale");
  assert.match(blocked.text, /수집됨 · 검증에 막혀 미반영/);
  assert.doesNotMatch(blocked.text, /지연/);

  // 기사 자체를 못 모은 날은 다른 문구여야 한다.
  const collectFailed = describeCollectionLag({
    heartbeat: {
      lastRunKstDate: "2026-08-15",
      lastRunOutcome: "failure",
      collectOutcome: "failure",
    },
    todayKstDate: "2026-08-15",
  });
  assert.match(collectFailed.text, /마지막 수집 실패/);
});

test("검증에 막힌 날도 실행 흔적이 공개 페이지까지 간다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );

  // 되돌린 상태로 다시 검증한다. 통과하면 깨뜨린 것은 코드가 아니라 그날의 데이터다.
  assert.match(workflow, /되돌린 상태 재검증[\s\S]{0,400}continue-on-error: true[\s\S]{0,80}npm test/);
  // 그때만 배포가 나간다. 코드가 깨진 날은 여전히 배포하지 않는다.
  assert.match(
    workflow,
    /steps\.verify\.outcome == 'success' \|\| steps\.verify_reverted\.outcome == 'success'/,
  );
  // 메일이 되돌려진 어제 파일을 읽지 않도록, 되돌리기 전에 사본을 떠 둔다.
  assert.match(workflow, /cp data\/daily-update-audit\.json tmp\/blocked-audit\.json/);
  assert.match(workflow, /--audit "\$audit"/);
});

test("검증에 막힌 날 메일이 무엇이 되돌려졌는지 말한다", async () => {
  const { buildReport } = await import("../scripts/build-daily-report.mjs");

  const report = buildReport({
    mode: "failure",
    todayKstDate: "2026-08-15",
    heartbeat: {
      lastRunKstDate: "2026-08-15",
      lastRunOutcome: "failure",
      collectOutcome: "success",
      verifyOutcome: "failure",
    },
    audit: {
      runs: [
        {
          consideredArticles: 323,
          appliedCount: 1,
          skippedCount: 317,
          primarySource: "google",
          applied: [
            {
              companyLegalName: "현대자동차 주식회사",
              previousStage: "S4",
              nextStage: "S3",
              previousEventDate: "2026-07-29",
              nextEventDate: "2026-08-14",
              sourceName: "인더스트리뉴스",
              sourceUrl: "https://industrynews.co.kr/news/articleView.html?idxno=84506",
            },
          ],
        },
      ],
    },
  });

  // 수집이 실패한 것으로 읽히면 안 된다.
  assert.match(report.text, /기사 수집은 끝났지만 회귀 검증이 실패/);
  assert.match(report.text, /되돌린 사실: 1건 \(공개 시드 반영 0건\)/);
  assert.match(report.text, /■ 검증에 막혀 되돌린 교섭/);
  assert.match(report.text, /현대자동차 주식회사/);

  // 수집 단계가 깨진 날은 다른 문장이어야 한다.
  const collectFailed = buildReport({
    mode: "failure",
    todayKstDate: "2026-08-15",
    heartbeat: { lastRunKstDate: "2026-08-15", lastRunOutcome: "failure", collectOutcome: "failure" },
  });
  assert.match(collectFailed.text, /기사 수집 단계가 실패/);
});

test("배포 예외는 이메일 인증 오류 하나만, 업로드가 끝난 경우에만 눈감아 준다", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
    "utf8",
  );

  // 예외를 넓히면 진짜 배포 실패가 초록으로 지나간다. 두 조건이 함께 걸려 있어야 한다.
  assert.match(
    workflow,
    /grep -q "10034"[\s\S]{0,120}grep -q "Uploaded er-radar"/,
    "오류 코드와 업로드 성공 흔적을 함께 확인해야 한다",
  );
  // 그 외의 실패는 원래 종료 코드로 그대로 실패해야 한다.
  assert.match(workflow, /exit "\$deploy_status"/);
  // 예외가 살아 있는 동안 매일 눈에 보여야 한다. 조용해지면 걷어낼 시점을 놓친다.
  assert.match(workflow, /::warning::Cloudflare 이메일 인증 대기 중/);
  // wrangler를 무조건 통과시키는 형태(|| true, continue-on-error)로 바뀌면 안 된다.
  assert.doesNotMatch(workflow, /wrangler deploy[^\n]*\|\|\s*true/);
});

// 수집은 매일 성공하는데 화면은 며칠째 그대로였다. 화면이 하이드레이션 뒤 DB로
// 시드를 덮어쓰는데, 일일 수집은 시드에만 쓰고 DB는 사람이 정정을 승인할 때만
// 바뀌기 때문이다. 2026-08-19에 멈춘 DB 행이 08-20·08-23 수집분을 계속 가렸다.
test("DB가 시드보다 낡았으면 수집 결과가 화면까지 간다", () => {
  const seed = {
    companyId: "hyundai-motor",
    stage: "S3",
    eventDate: "2026-08-23",
    factualStatus: "AUTO_COLLECTED_TITLE_BASIS",
    flowEvents: [{ date: "2026-08-23", stage: "S3" }],
  };
  const fact = {
    companyId: "hyundai-motor",
    stage: "S3",
    eventDate: "2026-08-19",
    flowEvents: [{ date: "2026-08-19", stage: "S3" }],
  };

  const decision = decideFactSource({ seed, fact });
  assert.equal(decision.use, "seed");
  assert.equal(decision.reason, "seed_has_newer_evidence");
});

// 반대 방향도 지켜야 한다. sk하이닉스 S5·포스코·기아의 최신 사건은 사람이 화면에서
// 정정해 DB에만 있고 시드에는 없다. 시드가 이기면 그 정정이 사라진다.
test("사람이 DB에만 남긴 정정은 낡은 시드에 덮이지 않는다", () => {
  const seed = {
    companyId: "sk-hynix",
    stage: "S3",
    eventDate: "2026-07-30",
    factualStatus: "VERIFIED_SOURCE",
    flowEvents: [{ date: "2026-07-30", stage: "S3" }],
  };
  const fact = {
    companyId: "sk-hynix",
    stage: "S5",
    eventDate: "2026-08-19",
    flowEvents: [{ date: "2026-08-19", stage: "S5" }],
  };

  assert.equal(decideFactSource({ seed, fact }).use, "db");
});

// 제목 기반 수집이 사람이 확인한 단계를 뒤로 돌리게 두면 안 된다. 파업·집회 보도는
// 교섭 진행 신호를 함께 담아서, 잠정합의가 확인된 교섭에 본교섭 제목이 하루 늦게
// 붙는 일이 실제로 생긴다.
test("제목 기반 수집은 날짜가 더 최근이어도 검증된 단계를 내리지 못한다", () => {
  const seed = {
    companyId: "sk-hynix",
    stage: "S3",
    eventDate: "2026-08-25",
    factualStatus: "AUTO_COLLECTED_TITLE_BASIS",
    flowEvents: [{ date: "2026-08-25", stage: "S3" }],
  };
  const fact = {
    companyId: "sk-hynix",
    stage: "S5",
    eventDate: "2026-08-19",
    flowEvents: [{ date: "2026-08-19", stage: "S5" }],
  };

  const decision = decideFactSource({ seed, fact });
  assert.equal(decision.use, "db");
  assert.equal(decision.reason, "title_basis_cannot_lower_verified_stage");

  // 같은 날짜라도 단계를 올리는 쪽이면 시드가 이긴다.
  const promoting = decideFactSource({
    seed: { ...seed, stage: "S6" },
    fact,
  });
  assert.equal(promoting.use, "seed");
});

// 대표 사건만 보면 경과에 더 늦은 사건이 들어온 쪽이 낡은 것으로 잘못 판정된다.
test("최신 여부는 대표 사건이 아니라 경과까지 훑어 정한다", () => {
  const seed = {
    stage: "S3",
    eventDate: "2026-08-01",
    factualStatus: "VERIFIED_SOURCE",
    flowEvents: [{ date: "2026-08-27", stage: "S3" }],
  };
  const fact = { stage: "S3", eventDate: "2026-08-19", flowEvents: [] };

  assert.equal(latestEvidenceDate(seed), "2026-08-27");
  assert.equal(decideFactSource({ seed, fact }).use, "seed");
});

// DB에 행이 아예 없는 연도는 예전부터 시드로 그렸다. 그 동작은 그대로여야 한다.
test("DB에 없는 법인·연도는 시드로 계속 그린다", () => {
  assert.equal(decideFactSource({ seed: { eventDate: "2026-01-01" }, fact: null }).use, "seed");
});

// 2026-08-25 수집이 카카오를 S7(최종 체결·발효)로 올렸다. 근거 제목은
// "임금협상 잠정합의...최종타결 '눈앞'"이었다. 아직 타결되지 않았다는 뜻인데,
// final_agreement 가드가 예정·전망·기대·목표·계획만 막고 있어 임박 표현이 그대로
// 통과했다. 체결은 이 프로젝트에서 서명·조인·발효 근거를 요구하는 단계라 특히 위험하다.
test("타결이 임박했다는 제목을 체결로 읽지 않는다", async () => {
  for (const title of [
    "카카오 노사, 임금협상 잠정합의...최종타결 '눈앞'",
    "카카오 노사 임금협상 최종 타결 임박",
    "카카오 노사 임금협상 타결 목전",
  ]) {
    const classification = await classifyTitle(title, "kakao");
    assert.notEqual(classification.statusCode, "S7", `${title} → S7로 잘못 올라간다`);
  }
});

// 같은 제목에 잠정합의와 최종타결이 함께 있으면 그 기사가 말하는 것은 잠정합의다.
// 다만 조인·체결·서명·발효가 함께 적힌 제목은 실제 타결 보도이므로 막으면 안 된다.
test("잠정합의가 적힌 제목은 체결로 올리지 않되 조인 보도는 통과시킨다", async () => {
  const tentative = await classifyTitle(
    "카카오 노사, 임금협상 잠정합의로 최종타결 수순",
    "kakao",
  );
  assert.notEqual(tentative.statusCode, "S7");

  const signed = await classifyTitle("카카오 노사, 잠정합의안 가결 뒤 임단협 조인식", "kakao");
  assert.equal(signed.statusCode, "S7");
});

// 공개 시드에 서명 근거 없는 S7이 들어 있으면 화면이 "체결"로 단정한다.
//
// 사람이 검증한 행은 대상이 아니다. LG전자 2026년 행은 사내 공지의 "임금 4% 인상 확정"을
// 근거로 사람이 S7로 판단했고, 그 판단까지 제목 낱말로 되짚지는 않는다. 위험한 것은
// 제목만 보고 자동으로 올라간 S7이다.
test("자동 수집이 올린 체결 표기는 서명·조인 근거를 동반한다", async () => {
  const seed = JSON.parse(
    await readFile(new URL("../data/current-2026-fact-seed.json", import.meta.url), "utf8"),
  );
  const autoSettled = seed.records.filter(
    (candidate) =>
      candidate.stage === "S7" && candidate.factualStatus === "AUTO_COLLECTED_TITLE_BASIS",
  );
  for (const record of autoSettled) {
    const evidence = `${record.title} ${record.factSummary} ${record.annotation}`;
    assert.match(
      evidence,
      /조인|서명|체결|발효/,
      `${record.companyId}의 S7에 서명·조인 근거가 없다: ${record.title}`,
    );
    assert.doesNotMatch(
      evidence,
      /눈앞|임박|초읽기|코앞|목전|수순/,
      `${record.companyId}의 S7 근거가 임박 표현이다: ${record.title}`,
    );
  }
});

test("라틴 약칭과 한글 음차를 같은 회사로 읽는다", async () => {
  const { matchingAliases } = await import("../scripts/collect-news.mjs");

  // 기사 제목은 같은 회사를 "LG화학"과 "엘지화학"으로 섞어 쓴다. 별칭 목록에 두 표기를
  // 적어 두는 것만으로는 적어 두지 않은 조합을 계속 놓친다.
  assert.deepEqual(matchingAliases("엘지화학 노사, 임단협 12차 교섭", ["LG화학"]), ["LG화학"]);
  assert.deepEqual(matchingAliases("㈜엘지디스플레이 임금·단체협상 타결", ["LG디스플레이"]), [
    "LG디스플레이",
  ]);
  assert.deepEqual(matchingAliases("에스케이하이닉스 임단협 잠정합의", ["SK하이닉스"]), [
    "SK하이닉스",
  ]);
  // 접는 방향은 한쪽이면 된다. 별칭이 음차이고 제목이 약칭인 경우도 같은 함수를 지난다.
  assert.deepEqual(matchingAliases("LG유플러스 노조 4차 교섭 결렬", ["엘지유플러스"]), [
    "엘지유플러스",
  ]);
  assert.deepEqual(matchingAliases("한국지엠 노사 임단협 조인", ["한국GM"]), ["한국GM"]);

  // 다른 회사까지 끌어오면 안 된다.
  assert.deepEqual(matchingAliases("삼성전자 노조 총파업", ["LG전자"]), []);
});

test("수집기 설정의 모든 법인이 음차 표기로도 잡힌다", async () => {
  const { matchingAliases } = await import("../scripts/collect-news.mjs");
  const config = JSON.parse(
    await readFile(new URL("../data/source-config.json", import.meta.url), "utf8"),
  );

  const transliterations = [
    ["LG", "엘지"],
    ["SK", "에스케이"],
    ["KB", "케이비"],
    ["GM", "지엠"],
    ["HD", "에이치디"],
  ];

  const missed = [];
  for (const company of config.companies) {
    for (const [latin, hangul] of transliterations) {
      if (!company.name.includes(latin)) continue;
      const spelledOut = company.name.replaceAll(latin, hangul);
      if (matchingAliases(`${spelledOut} 노사 임단협 타결`, company.aliases).length === 0) {
        missed.push(`${company.id}: ${spelledOut}`);
      }
    }
  }
  assert.deepEqual(missed, [], `음차 표기로 잡히지 않는 법인: ${missed.join(", ")}`);
});

test("수집 예정 시각이 실제 스케줄과 어긋나지 않는다", async () => {
  // 화면과 설정은 06:30이라고 적어 두고 워크플로는 06:34에 걸려 있었다. 사람이 보는
  // 시각과 실제 발화 시각이 다르면 "왜 안 돌았지"를 엉뚱한 데서 찾게 된다.
  const [config, workflow, page] = await Promise.all([
    readFile(new URL("../data/source-config.json", import.meta.url), "utf8"),
    readFile(
      new URL("../.github/workflows/daily-bargaining-update.yml", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  ]);

  const policy = JSON.parse(config).collectionPolicy;
  // UTC cron을 KST로 되돌린다. 한국은 일광절약시간을 쓰지 않아 항상 +9다.
  const scheduled = [...workflow.matchAll(/- cron: "(\d+) (\d+) \* \* \*"/g)].map(([, minute, hour]) => {
    const kstHour = (Number(hour) + 9) % 24;
    return `${String(kstHour).padStart(2, "0")}:${minute.padStart(2, "0")}`;
  });
  assert.ok(scheduled.length > 0, "워크플로에 schedule cron이 있어야 한다");

  assert.equal(
    scheduled[0],
    policy.recommendedRunTime,
    `설정의 수집 시각(${policy.recommendedRunTime})이 첫 스케줄(${scheduled[0]})과 다르다`,
  );
  assert.deepEqual(
    policy.retryRunTimes ?? [],
    scheduled.slice(1),
    "설정의 재시도 시각이 워크플로 예비 스케줄과 다르다",
  );
  assert.ok(
    page.includes(`매일 ${policy.recommendedRunTime} KST`),
    `화면 문구가 ${policy.recommendedRunTime} KST를 가리켜야 한다`,
  );
});

test("접수는 신원을 받고, 공개 반영은 관리자 인증에서만 일어난다", async () => {
  // 운영 관리 코드 한 칸이 접수를 막던 구조를 신원 입력으로 바꿨다. 신원은 인증이
  // 아니므로, 접수만으로 공개 데이터가 바뀌지 않는 순서가 그대로 남아야 한다.
  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");

  // 접수는 PENDING으로만 만든다.
  assert.match(worker, /status: "PENDING"/);
  // 공개 데이터를 바꾸는 곳은 서명 검증을 통과한 POST 승인 경로뿐이다.
  assert.match(worker, /validateReviewToken/);
  // 화면이 보내는 관리 코드 헤더는 더 이상 읽지 않는다.
  assert.doesNotMatch(worker, /x-dashboard-admin-code/);

  // 주석은 왜 없앴는지를 남겨야 하므로 선택자·입력 값에서만 사라졌는지 본다.
  const page = (await readFile(new URL("../app/page.tsx", import.meta.url), "utf8"))
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .replaceAll(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(page, /운영 관리 코드/);
  assert.doesNotMatch(page, /adminCode/);
  for (const field of [
    "requesterOrganization",
    "requesterCompany",
    "requesterJobTitle",
    "requesterPhone",
    "requesterEmail",
  ]) {
    assert.ok(page.includes(field), `신청자 입력이 빠졌다: ${field}`);
  }
});

test("접수 즉시 인증 메일을 보내는 경로가 있다", async () => {
  // 아침 보고 메일은 하루에 한 번이라 오후 요청은 다음 날까지 아무도 모른다.
  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(worker, /notifyAdminOfRequest/);
  assert.match(worker, /request-notify\.yml\/dispatches/);

  const workflow = await readFile(
    new URL("../.github/workflows/request-notify.yml", import.meta.url),
    "utf8",
  );
  // 토큰 권한을 넓히지 않으려고 workflow_dispatch로 받는다. repository_dispatch는
  // contents:write가 필요한데 워커 토큰은 actions:write 하나뿐이다.
  assert.match(workflow, /^on:\n\s+workflow_dispatch:/m);
  const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("permissions:"));
  assert.doesNotMatch(triggers, /repository_dispatch/);
  // 서명 비밀값은 저장소에서만 쓴다.
  assert.match(workflow, /DASHBOARD_ADMIN_CODE/);

  const { buildRequestNotice } = await import("../scripts/build-request-notice.mjs");
  const notice = buildRequestNotice({
    kind: "company",
    requestId: "00000000-0000-4000-8000-000000000001",
    subject: "테스트 주식회사",
    requester: "주식회사 A 인사팀 책임",
    requesterEmail: "a@example.com",
    reviewUrl: "https://er-radar.example/admin/review?kind=company",
  });
  assert.match(notice.subject, /추적 기업 추가 요청/);
  assert.equal(notice.pendingReviews.length, 1);
  // 본문에 요청 내용을 다 담지 않는다. 확인은 링크에서 한다.
  assert.doesNotMatch(notice.text, /근거 원문/);
});

// 2026-09-01~14 동안 공개 기록이 한 법인도 갱신되지 않았다. 수집은 매일 성공했고 기사도
// 있었다(현대차 조인식, 포스코 첫 파업·교섭 재개, HD현대중공업 결렬·부분파업, SK하이닉스
// 수정 잠정합의). 막힌 경로를 실제 제목으로 하나씩 고정한다.
test("검색어 맥락만으로 붙은 법인 때문에 복수 법인 기사가 되지 않는다", async () => {
  // 두산에너빌리티 검색 결과에도 걸린 포스코 기사다. 제목에는 포스코만 있다.
  const classification = await classifyTitle(
    "포스코 노사 15일 교섭 재개...결렬시 16일부터 120시간 부분파업",
    "doosan-enerbility",
  );
  assert.deepEqual(
    classification.companies.map((company) => company.companyId),
    ["posco"],
  );
  assert.ok(!classification.reasonCodes.includes("multiple_companies"));

  // 제목에 법인이 없을 때는 여전히 검색 맥락으로 잇되 검토 대기로 둔다.
  const contextOnly = await classifyTitle("노사, 임금협상 교섭 재개", "posco");
  assert.deepEqual(contextOnly.companies.map((company) => company.companyId), ["posco"]);
  assert.equal(contextOnly.eligibleForStatusAggregation, false);
});

test("복수노조 법인의 단위 없는 제목은 공개 기록의 교섭 테이블로 잇는다", async () => {
  // 포스코는 2026년이 임금교섭 해라 "임단협"은 주기 충돌 주석이 붙는다. 주석은 남기되
  // 단계 반영까지 막지 않는다.
  const posco = await classifyTitle("포스코 노사 임단협 교섭 재개", "posco");
  assert.ok(posco.annotations.agreementType.cycleConflict);
  const poscoMatch = posco.companies[0];
  assert.equal(poscoMatch.bargainingUnitScope, "public_record_default");
  assert.equal(poscoMatch.tracksPublicRecordUnit, true);
  assert.equal(posco.eligibleForStatusAggregation, true);

  // 같은 법인의 다른 교섭단위 기사는 직영이지만 공개 기록을 바꾸지 않는다.
  const pilots = await classifyTitle(
    "대한항공 조종사노조, 11년 만에 노동쟁의 조정 신청",
    "korean-air",
  );
  assert.equal(pilots.scopeClassification, "PRIMARY_DIRECT_UNION");
  assert.equal(pilots.companies[0].tracksPublicRecordUnit, false);
  assert.equal(pilots.eligibleForStatusAggregation, false);
  assert.ok(pilots.reasonCodes.includes("different_bargaining_unit"));

  // 단위 이름이 없어도 다른 노조를 가리키는 말이 있으면 공개 테이블로 잇지 않는다.
  const office = await classifyTitle("HD현대중공업 사무직 노사, 임금협상 교섭 재개", "hd-hyundai-heavy-industries");
  assert.notEqual(office.companies[0].bargainingUnitScope, "public_record_default");
  assert.equal(office.eligibleForStatusAggregation, false);

  const otherUnit = verifiedArticle();
  otherUnit.classification.companies = [{ companyId: "korean-air", tracksPublicRecordUnit: false }];
  assert.equal(selectCandidate(otherUnit).reason, "different_bargaining_unit");
});

test("교착·조정 기사는 교섭 사유 주석이 미확인이어도 단계 반영 후보가 된다", async () => {
  // 교착 사유의 인과관계는 제목으로 확정할 수 없어 늘 검토 표시가 붙는다. 반영기는 그
  // 주석을 쓰지 않으므로 단계 반영까지 막으면 S4는 영영 자동 반영되지 않는다.
  const classification = await classifyTitle(
    "두산에너빌리티 노조, 임단협 노동위 조정 신청",
    "doosan-enerbility",
  );
  assert.equal(classification.statusCode, "S4");
  assert.equal(classification.annotations.impasseReason.needsReview, true);
  assert.equal(classification.eligibleForStatusAggregation, true);
});

test("임금교섭 조인식은 체결로, 조인 예정은 체결로 읽지 않는다", async () => {
  const signed = await classifyTitle("현대차 노사, 2026년 임금교섭 조인식 가져");
  assert.equal(signed.statusCode, "S7");
  assert.equal(signed.retainMainState, false);
  assert.equal(signed.eligibleForStatusAggregation, true);

  const planned = await classifyTitle("현대차 노사, 임금교섭 조인식 다음주 열기로");
  assert.ok(
    planned.statusCode !== "S7" || planned.retainMainState,
    "예정된 조인식으로 체결 단계를 반영하면 안 된다",
  );
  assert.equal(planned.eligibleForStatusAggregation && planned.statusCode === "S7", false);
});

test("부결을 되짚으며 다시 맺은 잠정합의는 부결로 읽지 않는다", async () => {
  // 금호타이어는 8월 25일 부결 뒤 9월 17일 두 번째 잠정합의에 이르렀다. 그런데
  // 제목의 '부결'이 tentative_rejected 예외에 걸려 재교섭(S3)으로 되돌아갔다.
  const reagreed = [
    "금호타이어 노사, 임단협 '잠정 합의'...부결 20여일 만에 재교섭 결실",
    "금호타이어 임단협, 부결 20여일 만에 '두 번째 잠정합의'",
    "금호타이어 노사, 임금·단협 잠정 합의안 재도출",
  ];
  for (const title of reagreed) {
    const classification = await classifyTitle(title, "kumho-tire");
    assert.equal(classification.statusCode, "S5", title);
    assert.equal(classification.retainMainState, false, title);
    assert.equal(classification.eligibleForStatusAggregation, true, title);
  }

  // 진짜 부결은 그대로 부결이다.
  const rejected = await classifyTitle(
    "금호타이어 임단협 잠정합의안 부결...노조원 54% 반대",
    "kumho-tire",
  );
  assert.equal(rejected.statusCode === "S5", false);

  const resumedStrike = await classifyTitle("현대차 잠정합의 부결 뒤 파업 재개");
  assert.equal(resumedStrike.statusCode === "S5", false);
});

test("법인명으로 시작하는 다른 회사의 노사 기사는 그 법인으로 보지 않는다", async () => {
  // "삼성전자서비스 노사, 임단협 체결"이 별칭 '삼성전자'에 걸려 삼성전자의 2026년
  // 조인식 기록을 덮어쓰려 했다(2026-09-17 수집본). 별칭 뒤는 단어 경계여야 한다.
  const affiliates = [
    ["삼성전자서비스 노사, 임단협 체결...임금 4.1% 인상", "samsung-electronics"],
    ["카카오뱅크 노조, 31일 전면 파업..\"임금교섭 결렬\"", "kakao"],
    ["쿠팡CFS 노사, 단체협약 체결...노조 활동 보장", "coupang"],
    ["코레일네트웍스 노사, 50여 일 파업 끝에 잠정 합의안 마련", "korail"],
  ];
  for (const [title, companyId] of affiliates) {
    const classification = await classifyTitle(title, companyId);
    assert.equal(
      classification.eligibleForStatusAggregation,
      false,
      `다른 법인 기사를 반영하면 안 된다: ${title}`,
    );
  }

  // 붙여 쓴 노조·노사 표현과 조사 한 글자는 그대로 같은 법인으로 읽는다.
  const direct = [
    ["포스코노조, 임금협상 결렬 선언", "posco"],
    ["현대차 노사, 임금협상 잠정합의안 마련", "hyundai-motor"],
    ["쿠팡 노사, 단체교섭 결렬", "coupang"],
  ];
  for (const [title, companyId] of direct) {
    const classification = await classifyTitle(title, companyId);
    assert.equal(classification.scopeClassification, "PRIMARY_DIRECT_UNION", title);
  }
});

test("잠정합의를 예고·발표 예정으로 쓴 제목은 잠정합의로 반영하지 않는다", async () => {
  // 2026-09-17 수집본에도 "SK하이닉스 노사, 밤샘 교섭 끝 임단협 잠정합의 수순"이
  // S5로 남아 있었다. '수순·임박·발표 예정'은 아직 합의가 없다는 뜻인데 제목에
  // '잠정합의'가 들어 있다는 이유만으로 잠정합의 단계가 됐다.
  const pending = [
    "SK하이닉스 노사, 밤샘 교섭 끝 임단협 잠정합의 수순",
    "SK하이닉스 노사, 마라톤 교섭 끝 임단협 잠정합의 수순...\"세부내용 곧 발표\"",
    "SK하이닉스 노사 교섭 마무리 수순...곧 잠정합의안 정리",
    "현대차 노사, 오늘 잠정합의안 발표 예정",
    "현대차 노사, 잠정합의안 발표 앞두고 막판 조율",
    "현대차 노사, 잠정합의안 도출 전망...이르면 내일 발표",
    "현대차 노사 잠정합의 임박...타결 초읽기",
    "현대차 노사, 잠정합의 여부 주목",
    "현대차 사측, 잠정합의안 제시...노조는 유보",
  ];
  for (const title of pending) {
    const classification = await classifyTitle(title, "sk-hynix");
    assert.equal(
      classification.statusCode === "S5" && !classification.retainMainState,
      false,
      `아직 이루어지지 않은 잠정합의를 반영하면 안 된다: ${title}`,
    );
    assert.equal(classification.eventState, "planned", title);
    assert.equal(classification.eligibleForStatusAggregation, false, title);
  }
});

test("실제로 이루어진 잠정합의는 계속 잠정합의로 반영한다", async () => {
  // 위 가드가 넓어지면 진짜 잠정합의까지 막힌다. 2026년에 실제로 반영된 제목을
  // 그대로 넣어 회귀를 잡는다. '봉합 수순'처럼 수순이 다른 말에 붙은 제목도 포함한다.
  const agreed = [
    ["현대차 노사, 임금협상 잠정합의안 마련..기본급 10만원 인상", "hyundai-motor"],
    ["[속보] SK하이닉스 노사, 수정 잠정합의안 마련...성과급 주식 선택권 강화", "sk-hynix"],
    ["SK하이닉스 노사, 임단협 잠정합의...성과급 60% 자사주로", "sk-hynix"],
    ["현대모비스 노사, 임단협 잠정합의...성과금 400%+1320만원", "hyundai-mobis"],
    ["현대모비스 노사, 임단협 잠정합의안 도출", "hyundai-mobis"],
    ["카카오 노사, 두 달 갈등 끝 임금협상 잠정 합의...‘봉합 수순’", "kakao"],
    ["카카오 노사, 임금협상 잠정 합의...내주 조합원 설명회 후 찬반투표", "kakao"],
    ["금호타이어 노사, 임단협 잠정 합의...기본급 3% 인상", "kumho-tire"],
  ];
  for (const [title, companyId] of agreed) {
    const classification = await classifyTitle(title, companyId);
    assert.equal(classification.statusCode, "S5", title);
    assert.equal(classification.retainMainState, false, title);
    assert.equal(classification.eligibleForStatusAggregation, true, title);
  }
});

test("노조·노사 없이 법인의 임단협을 주어로 쓴 제목도 직영으로 본다", async () => {
  const hhi = await classifyTitle(
    "HD현대중공업 임단협 결렬... 결국 2일부터 부분파업 돌입",
    "hd-hyundai-heavy-industries",
  );
  assert.equal(hhi.scopeClassification, "PRIMARY_DIRECT_UNION");
  assert.equal(hhi.companies[0].scopeEvidenceTier, "COMPANY_BARGAINING_TERM_NO_EXCLUSION_SIGNAL");
  assert.equal(hhi.statusCode, "S4");

  const postMediation = await classifyTitle(
    "삼성바이오로직스 노사, 8일 사후 조정...임금협상 돌파구 찾나",
    "samsung-biologics",
  );
  assert.equal(postMediation.statusCode, "S4");

  // 별칭이 다른 법인 이름의 앞부분이면 근거가 아니다.
  for (const [title, companyId] of [
    ["카카오뱅크 임단협 결렬... 본사·계열사 총파업에 참전하나", "kakao"],
    ["현대제철, 현대차그룹 첫 임단협 잠정합의...성과급 300%", "hyundai-motor"],
  ]) {
    const classification = await classifyTitle(title, companyId);
    const match = classification.companies.find((company) => company.companyId === companyId);
    assert.notEqual(
      match?.scopeEvidenceTier,
      "COMPANY_BARGAINING_TERM_NO_EXCLUSION_SIGNAL",
      `${title}은 ${companyId}의 교섭 근거가 아니다`,
    );
  }

  // 하청 신호가 있으면 여전히 격리된다.
  const subcontracted = await classifyTitle("현대차 하청 임단협 결렬", "hyundai-motor");
  assert.equal(subcontracted.scopeClassification, "SUBCONTRACTOR_UNION_EXCLUDED");
});

test("같은 배치의 기사를 날짜순으로 적용해 뒤늦은 낮은 단계 제목이 앞선 사건을 덮지 않는다", async () => {
  const workingDirectory = await mkdtemp(join(tmpdir(), "bargaining-apply-fallback-"));
  const candidatesPath = join(workingDirectory, "candidates.json");
  const seedPath = join(workingDirectory, "seed.json");
  const auditPath = join(workingDirectory, "audit.json");

  // 기록은 S6(찬반투표). 조인식(9/2)이 먼저 반영되고, 뒤에 온 명시 근거 없는 S3 제목(9/5)은
  // 하강 방지에 막혀야 한다.
  const followUp = verifiedArticle({
    title: "현대차 노사 교섭 후속 논의",
    publishedAt: "2026-09-05T02:00:00.000Z",
    originalUrl: "https://example.com/follow-up",
  });
  Object.assign(followUp.classification, { statusCode: "S3", statusBasis: "stage_mapping" });
  const signing = verifiedArticle({
    title: "현대차 노사, 2026년 임금교섭 조인식 가져",
    publishedAt: "2026-09-02T02:00:00.000Z",
    originalUrl: "https://example.com/signing",
  });
  Object.assign(signing.classification, { statusCode: "S7", statusLabel: "최종 체결·발효" });

  await writeFile(
    candidatesPath,
    JSON.stringify({
      batch: { status: "complete", kstDate: "2026-09-06", primarySource: "google" },
      articles: [followUp, signing],
    }),
  );
  await writeFile(
    seedPath,
    JSON.stringify({
      schemaVersion: 1,
      asOf: "2026-09-01",
      records: [seedRecord({ stage: "S6", eventDate: "2026-08-31", factualStatus: "AUTO_COLLECTED_TITLE_BASIS" })],
    }),
  );

  try {
    await runScript("node", [APPLY_SCRIPT, "--candidates", candidatesPath, "--seed", seedPath, "--audit", auditPath]);
    const record = JSON.parse(await readFile(seedPath, "utf8")).records[0];
    assert.equal(record.stage, "S7");
    assert.equal(record.eventDate, "2026-09-02");

    const audit = JSON.parse(await readFile(auditPath, "utf8"));
    assert.equal(audit.runs[0].skippedReasonCounts.stage_downgrade_without_explicit_evidence, 1);
  } finally {
    await rm(workingDirectory, { recursive: true, force: true });
  }
});

test("잠정합의가 부결돼 재교섭으로 돌아가면 거부된 안의 타결 조건을 지운다", () => {
  const record = seedRecord({
    stage: "S5",
    settlementTerms: [{ field: "임금", value: "기본급 3% 인상" }],
  });
  const reopened = verifiedArticle();
  Object.assign(reopened.classification, { statusCode: "S3", statusBasis: "exception_transition" });
  assert.equal(applyArticleToRecord(record, reopened, "2026-08-25").settlementTerms, undefined);

  const ratified = verifiedArticle();
  Object.assign(ratified.classification, { statusCode: "S6" });
  assert.deepEqual(
    applyArticleToRecord(record, ratified, "2026-08-25").settlementTerms,
    record.settlementTerms,
  );
});

test("사후조정 합의 불발을 조정 성립으로 읽지 않는다", async () => {
  const classification = await classifyTitle(
    "삼성바이오로직스 임단협, 1차 사후조정서 합의 불발...추석 전 타결 가능할까",
    "samsung-biologics",
  );
  assert.notEqual(classification.parallelStates.dispute.code, "MEDIATION_SETTLED");
  assert.notEqual(classification.statusCode, "S7");

  const settled = await classifyTitle("삼성바이오로직스 노사, 사후조정서 합의...임금협상 타결", "samsung-biologics");
  assert.equal(settled.parallelStates.dispute.code, "MEDIATION_SETTLED");
});

test("같은 날 같은 단계의 후속 보도는 경과에 한 번만 남긴다", () => {
  const first = verifiedArticle({ originalUrl: "https://example.com/a" });
  const second = verifiedArticle({ originalUrl: "https://example.com/b" });
  const once = applyArticleToRecord(seedRecord(), first, "2026-08-20");
  const twice = applyArticleToRecord(once, second, "2026-08-20");
  assert.equal(twice.flowEvents.filter((event) => event.date === "2026-08-20").length, 1);
});


test("comparison headlines bind agreement evidence to the employer clause", async () => {
  for (const title of [
    "삼성重 이어 HD현대重도 잠정합의...한화오션은 지지부진",
    "삼성重 이어 HD현대重도 잠정합의…한화오션은 지지부진",
    "HD현대重 잠정합의; 한화오션은 협상 난항",
    "HD현대重 잠정합의 반면 한화오션은 교섭 진행",
  ]) {
    const result = await classifyTitle(title, "hanwha-ocean");
    assert.notEqual(result.statusCode, "S5", title);
    assert.notEqual(result.parallelStates.agreement.code, "TENTATIVE_AGREEMENT", title);
    assert.ok(result.reasonCodes.includes("company_clause_evidence"), title);
  }
  const pending = await classifyTitle(
    "삼성重 이어 HD현대重도 잠정합의…한화오션은 지지부진", "hanwha-ocean", 2026,
    "한화오션 노사는 실무교섭을 매일 진행하고 있다.",
  );
  assert.equal(pending.statusCode, "S3");
  assert.equal(pending.eligibleForStatusAggregation, true);
  assert.equal(pending.stageEvidence.text, "한화오션 노사는 실무교섭을 매일 진행하고 있다");
  assert.equal(pending.stageEvidence.basis, "publisher_body_subject_predicate");
  const agreed = await classifyTitle("한화오션 노사 잠정합의…기본급 10만원 인상", "hanwha-ocean");
  assert.equal(agreed.statusCode, "S5");
  assert.equal(agreed.eligibleForStatusAggregation, true);
});



test("delay is bound to its grammatical topic, not a generic stage keyword", async () => {
  const examples = [
    ["한화오션 교섭 요구안 제시가 지지부진", "S1", "demand_preparation"],
    ["한화오션 노조 요구안 확정이 지연", "S1", "demand_preparation"],
    ["한화오션 노사 본교섭 개시가 지연", "S1", "bargaining_opening"],
    ["한화오션 노사 교섭창구 단일화가 지지부진", "S2", "representation"],
    ["한화오션 노사 본교섭이 지지부진", "S3", "ongoing_bargaining"],
    ["한화오션 노사 잠정합의안 도출이 지지부진", "S3", "agreement_formation"],
    ["한화오션 노사 잠정합의안 인준이 지연", "S5", "ratification"],
    ["한화오션 노사 협약 서명이 지연", "S5", "signature"],
  ];
  for (const [title, expected, topic] of examples) {
    const c = await classifyTitle(title, "hanwha-ocean");
    assert.equal(c.statusCode, expected, title);
    assert.equal(c.stageEvidence.topic, topic, title);
    assert.equal(c.eligibleForStatusAggregation, true, title);
    assert.equal(c.retainMainState, topic === "signature", title);
  }
  const breakdown = await classifyTitle("한화오션 노사 본교섭 결렬 선언", "hanwha-ocean");
  assert.equal(breakdown.statusCode, "S4");
});

test("an omitted headline topic is resolved from that employer's body, not a rival", async () => {
  const title = "HD현대重 잠정합의…한화오션은 지지부진";
  for (const [body, stage] of [
    ["한화오션 노조는 교섭 요구안 제시가 지지부진하다.", "S1"],
    ["한화오션 노사는 본교섭이 지지부진하다.", "S3"],
  ]) {
    const c = await classifyTitle(title, "hanwha-ocean", 2026, body);
    assert.equal(c.statusCode, stage, body);
    assert.equal(c.eligibleForStatusAggregation, true, body);
  }
  const rival = await classifyTitle(title, "hanwha-ocean", 2026,
    "HD현대중공업 노사는 실무교섭을 매일 진행하고 있다.");
  assert.notEqual(rival.statusCode, "S3");
  const subcontractor = await classifyTitle(title, "hanwha-ocean", 2026,
    "한화오션 하청 노조는 본교섭이 지지부진하다.");
  assert.equal(subcontractor.eligibleForStatusAggregation, false);
});

test("October 2 report article separates employers across a middle dot and uses direct-union body evidence", async () => {
  const title = "HD현대重 잠정합의·한화오션은 크레인 농성...조선 임단협 뇌관, 거제로 옮겨붙었다";
  const body = "HD현대중공업 노사는 잠정합의안을 도출했다.\n한화오션 노사는 교섭을 이어가고 있다.\n노사는 매일 실무교섭을 진행하고 있다.\n한화오션 하청노조는 고공농성을 시작했다.";
  const hanwha = await classifyTitle(title, "hanwha-ocean", 2026, body);
  const hyundai = await classifyTitle(title, "hd-hyundai-heavy-industries", 2026, body);
  assert.equal(hanwha.statusCode, "S3");
  assert.equal(hanwha.eligibleForStatusAggregation, true);
  assert.equal(hyundai.statusCode, "S5");
  assert.equal(hyundai.eligibleForStatusAggregation, true);
  assert.equal(hanwha.parallelStates.agreement.code, "NONE");
  const config = JSON.parse(await readFile(new URL("../data/source-config.json", import.meta.url), "utf8"));
  validateConfiguration(config);
  const stale = verifiedArticle({title, classification: {...verifiedArticle().classification,
    companies: [{companyId: "hanwha-ocean"}]}});
  assert.equal(selectCandidate(stale, config).reason, "employer_stage_evidence_mismatch");
});

test("employer attribution is independent of punctuation, order and abbreviated names", async () => {
  for (const separator of ["·", ", ", "…", "...", " 반면 ", " "]) {
    for (const other of ["HD현대重", "HD현대중공업"]) {
      for (const title of [
        `${other} 잠정합의${separator}한화오션 노사 교섭 요구안 제시가 지지부진`,
        `한화오션 노사 교섭 요구안 제시가 지지부진${separator}${other} 잠정합의`,
      ]) {
        const c = await classifyTitle(title, "hanwha-ocean");
        assert.equal(c.statusCode, "S1", title);
        assert.equal(c.eligibleForStatusAggregation, true, title);
      }
    }
  }
});

test('untracked comparison employers cannot lend their agreement to LG Uplus', async () => {
  const body = '반면 LG유플러스는 노사 간 임금 인상률을 둘러싼 이견을 좁히지 못하며 협상에 난항을 겪고 있다.\nLG유플러스 노사는 오는 15일 제12차 본교섭을 진행할 예정이다.\n노조 측은 이후 합의점을 찾지 못할 경우 조정을 신청할 예정이다.';
  for (const rival of ['KT', 'ABC', 'SK텔레콤']) {
    for (const title of [`${rival}는 잠정합의, LGU+는 평행선···통신사 임단협 희비`, `LGU+는 평행선, ${rival}는 잠정합의···통신사 임단협 희비`]) {
      const result = await classifyTitle(title, 'lg-uplus', 2026, body);
      assert.equal(result.statusCode, 'S3', title);
      assert.equal(result.eligibleForStatusAggregation, true);
      assert.equal(result.parallelStates.agreement.code, 'NONE');
      assert.equal(result.stageEvidence.basis, 'publisher_body_subject_predicate');
      assert.doesNotMatch(result.stageEvidence.text, /KT|ABC|SK텔레콤/);
    }
  }
  const demand = await classifyTitle('KT는 잠정합의, LGU+는 평행선···임단협', 'lg-uplus', 2026, 'LG유플러스 교섭 요구안 제시가 지지부진하다.');
  assert.equal(demand.statusCode, 'S1');
  const config = JSON.parse(await readFile(new URL('../data/source-config.json', import.meta.url), 'utf8'));
  validateConfiguration(config);
  const stale = verifiedArticle({title: 'KT는 잠정합의, LGU+는 평행선···통신사 임단협 희비'});
  stale.classification.companies = [{companyId:'lg-uplus', tracksPublicRecordUnit:true}];
  assert.equal(selectCandidate(stale, config).reason, 'employer_stage_evidence_mismatch');
});

test('a planned ratification vote does not advance a completed tentative agreement', async () => {
  for (const vote of ['7일 찬반투표', '내일 찬반투표', '다음 달 7일 찬반투표', '이달 말 찬반투표', '찬반투표 예정', '찬반투표를 앞두고', '찬반투표 남겨둬', '내일 찬반투표 실시']) {
    const result = await classifyTitle(`현대차 노사 임금협상 잠정합의...${vote}`);
    assert.equal(result.statusCode, 'S5', vote);
    assert.equal(result.eventState, 'occurred', vote);
    assert.equal(result.retainMainState, false, vote);
    assert.equal(result.parallelStates.agreement.code, 'RATIFICATION_SCHEDULED', vote);
    assert.equal(result.parallelStates.agreement.eventState, 'planned', vote);
  }
  for (const vote of ['찬반투표 돌입', '찬반투표 진행 중', '찬반투표 가결', '인준 완료']) {
    assert.equal((await classifyTitle(`현대차 노사 잠정합의안...${vote}`)).statusCode, ['찬반투표 가결','인준 완료'].includes(vote) ? 'S6' : 'S5', vote);
  }
  assert.notEqual((await classifyTitle('현대차 노사 잠정합의 예정...7일 찬반투표')).eventState, 'occurred');
});

test('confirmed rejection invalidates S5 even when the headline omits reopening', async () => {
  const title = '포스코 노조, 임금교섭 잠정합의안 찬반투표 부결...51.7% 반대';
  const classification = await classifyTitle(title, 'posco');
  assert.equal(classification.statusCode, 'S3');
  assert.equal(classification.eventState, 'occurred');
  assert.equal(classification.retainMainState, false);
  assert.equal(classification.eligibleForStatusAggregation, true);
  assert.equal(classification.parallelStates.agreement.code, 'RATIFICATION_REJECTED');
  const article = verifiedArticle({title, classification});
  assert.equal(selectCandidate(article).ok, true);
  assert.equal(blocksStageDowngrade({stage:'S5'}, article, new Map([['S3',3],['S5',5]])), false);
  const updated = applyArticleToRecord(seedRecord({stage:'S5', settlementTerms:{wage:'rejected'}}), article, '2026-11-07');
  assert.equal(updated.stage, 'S3');
  assert.equal(updated.settlementTerms, undefined);
  assert.equal(updated.flowEvents.at(-1).stage, 'S3');
  for (const suffix of ['부결 가능성', '부결 우려', '부결될 경우', '부결되지 않았다']) {
    const result = await classifyTitle(`포스코 임금교섭 잠정합의안 ${suffix}`, 'posco');
    assert.equal(result.eligibleForStatusAggregation && result.statusCode==='S3', false, suffix);
  }
  const rival = await classifyTitle('현대차 잠정합의안 부결, 포스코 임금협상 잠정합의', 'posco');
  assert.equal(rival.statusCode, 'S5');
});

test('a future reopening date is a plan even when the headline omits 예정', async () => {
  const publishedAt = '2026-11-13T05:00:00.000Z';
  const planned = await classifyTitle('삼성바이오 노사, 17일 교섭 재개…노조 "파업은 계속"', 'samsung-biologics', 2026, '', publishedAt);
  assert.equal(planned.eventState, 'planned');
  assert.equal(planned.statusBasis, 'scheduled_bargaining_resumption');
  assert.equal(planned.retainMainState, true);
  assert.equal(selectCandidate(verifiedArticle({classification:planned})).ok, false);
  for (const title of ['포스코 노사, 13일 교섭 재개', '포스코 노사, 12일 교섭 재개했다']) {
    const actual = await classifyTitle(title, 'posco', 2026, '', publishedAt);
    assert.equal(actual.eventState, 'occurred', title);
    assert.equal(actual.retainMainState, false, title);
  }
});

test('launcher failure reports successful fallback collection and token recovery separately', async () => {
  const {evaluateFreshness} = await import('../scripts/check-collection-freshness.mjs');
  const {buildReport} = await import('../scripts/build-daily-report.mjs');
  const heartbeat = {lastRunKstDate:'2026-11-17',lastRunOutcome:'success',lastLauncher:'schedule',lastCloudflareLaunchKstDate:'2026-11-11'};
  const health = evaluateFreshness({heartbeat,todayKstDate:'2026-11-17'});
  assert.deepEqual(health.issueKinds,['launcher']);
  assert.equal(health.fresh,false); // Do not suppress the broken primary scheduler.
  const report = buildReport({mode:'staleness',heartbeat,todayKstDate:'2026-11-17',freshnessProblems:health.problems});
  assert.match(report.subject,/주 예약 호출 중단/);
  assert.doesNotMatch(report.subject,/수집 지연/);
  assert.match(report.text,/오늘 수집은 완료/);
  assert.match(report.text,/rotate-dispatch-token.py/);
  assert.doesNotMatch(report.text,/force=true/);
  const delayed = evaluateFreshness({heartbeat,todayKstDate:'2026-11-18'});
  assert.deepEqual(delayed.issueKinds,['collection','launcher']);
  const both = buildReport({mode:'staleness',heartbeat,todayKstDate:'2026-11-18',freshnessProblems:delayed.problems});
  assert.match(both.subject,/수집 지연/);
  assert.match(both.text,/force=true/);
  assert.match(both.text,/rotate-dispatch-token.py/);
  const deployment = buildReport({mode:'staleness',heartbeat,todayKstDate:'2026-11-17',freshnessProblems:[...health.problems,'공개 페이지 배포 지연']});
  assert.match(deployment.subject,/배포·자동화 점검/);
});

test("후속 체결 보도는 사람이 확인한 실제 체결일을 발행일로 덮지 않는다", async () => {
  const {recordGateReason}=await import("../scripts/apply-daily-update.mjs");
  const signed=seedRecord({stage:"S7",eventDate:"2026-12-24",factualStatus:"VERIFIED_SOURCE"});
  const later=verifiedArticle({publishedAt:"2026-12-27T03:00:00Z"});
  later.classification.statusCode="S7";
  const ranks=new Map([["S5",50],["S7",70]]);
  assert.equal(recordGateReason(signed,later,ranks),"settled_record_already_verified");
  assert.equal(recordGateReason({...signed,factualStatus:"AUTO_COLLECTED_TITLE_BASIS"},later,ranks),null);
});

test("회귀 검증 실패로 되돌린 후보·반영 시드도 복구용 아티팩트에 보존한다", async () => {
  const workflow=await readFile(new URL("../.github/workflows/daily-bargaining-update.yml",import.meta.url),"utf8");
  const preservation=workflow.slice(workflow.indexOf("- name: 게시 실패 수집 자료 보존"),workflow.indexOf("- name: 되돌린 상태 재검증"));
  assert.match(preservation,/steps\.verify\.outcome != 'success'/);
  for(const file of ["blocked-audit.json","blocked-candidates.json","blocked-fact-seed.json"]) assert.ok(preservation.includes(file));
  assert.match(workflow,/cp data\/current-2026-fact-seed\.json tmp\/blocked-fact-seed\.json/);
});
