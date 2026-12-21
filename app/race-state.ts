/** 화면 연출만 파생한다. 공개 교섭 단계나 원본 사건은 변경하지 않는다. */
export type RaceEvent = {
  date: string;
  stage: string;
  label: string;
  summary?: string;
  sourceUrl?: string;
};
export type RaceInput = {
  stage: string;
  flowEvents: RaceEvent[];
  verifiedAt?: string;
};
export type RacePose =
  | "unknown"
  | "wait"
  | "tie"
  | "ready"
  | "run"
  | "stuck"
  | "cry"
  | "trudge"
  | "crawl"
  | "rise"
  | "careful"
  | "agree"
  | "approved"
  | "win"
  | "rest"
  | "sleep";
export type RaceState = {
  pose: RacePose;
  caption: string;
  rejectionCount: number;
  evidenceDate: string | null;
  evidence: string;
  days: number | null;
};
const dayGap = (start: string, end: string) =>
  Math.max(
    0,
    Math.floor(
      (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) /
        86400000,
    ),
  );
const textOf = (e: RaceEvent) => `${e.label} ${e.summary ?? ""}`;
// 쟁의행위 찬반투표의 부결은 합의안 부결이 아니다. 부정·예정 표현도 사건으로 만들지 않는다.
export function isAgreementRejection(e: RaceEvent) {
  const text = textOf(e);
  if (["S5", "S6", "S7"].includes(e.stage) && !/부결/.test(e.label))
    return false;
  const opposition = text.match(
    /(?:합의안|잠정합의)[^.!?]{0,35}?(\d{1,3}(?:\.\d+)?)%\s*반대/,
  );
  const rejected =
    /부결/.test(text) || Boolean(opposition && Number(opposition[1]) > 50);
  return (
    rejected &&
    /(?:잠정|합의안|임금협약안|임단협안|생산직 노조 부결)/.test(text) &&
    !/부결\s*(?:가능|예상|우려|시)|부결되지|부결\s*아님/.test(text)
  );
}
function strikeEvent(e: RaceEvent) {
  const text = textOf(e);
  return (
    /(?:부분|전면|총|시한부|경고)?파업|쟁의행위/.test(text) &&
    !/중단|종료|철회|준법투쟁\s*전환|투표|파업권|예고|예정|가능|피했다|피할|파업\s*(?:하루|D-|전)|돌입\s*(?:할|예정)|쟁의권/.test(
      text,
    ) &&
    /개시|돌입|벌였|진행|지속|이어|참여|열렸|실시|첫 파업|차 총파업/.test(text)
  );
}
export function deriveRaceState(input: RaceInput, asOf: string): RaceState {
  const events = input.flowEvents
    .map((e, i) => ({ ...e, order: i }))
    .filter((e) => e.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
    .map((e, order) => ({ ...e, order }));
  const last = events.at(-1);
  const rejections = events.filter(isAgreementRejection);
  const rejected = rejections.at(-1);
  const base: RaceState = {
    pose: "unknown",
    caption: "올해 현황 확인 중",
    rejectionCount: new Set(rejections.map((e) => e.date)).size,
    evidenceDate: last?.date ?? null,
    evidence: last ? textOf(last) : "공개된 교섭 경과 없음",
    days: null,
  };
  const state = (
    pose: RacePose,
    caption: string,
    extra: Partial<RaceState> = {},
  ) => ({ ...base, pose, caption, ...extra });
  if (input.stage === "S7") {
    const signed = events.find((e) => e.stage === "S7");
    if (!signed) return state("rest", "체결 확인 · 쉬는 중");
    const days = dayGap(signed.date, asOf);
    return state(
      days >= 30 ? "sleep" : days >= 7 ? "rest" : "win",
      days >= 30
        ? `체결 확인 후 ${days}일 · 꿀잠`
        : days >= 7
          ? "체결 완료 · 쉬는 중"
          : "결승선 통과!",
      { days, evidenceDate: signed.date, evidence: textOf(signed) },
    );
  }
  if (input.stage === "S6")
    return state(
      "approved",
      rejected ? "재합의안 가결 · 한숨 돌림" : "가결! 체결 확인 대기",
    );
  if (
    input.stage === "S5" &&
    (!rejected ||
      events.some(
        (e) =>
          e.stage === "S5" &&
          e.order > rejected.order &&
          e.date >= rejected.date &&
          !isAgreementRejection(e),
      ))
  ) {
    return state(
      rejected ? "careful" : "agree",
      rejected ? "다시 합의 · 이번엔 조심조심" : "잠정합의 · 투표 결과 대기",
    );
  }
  // 오래된 파업 개시 기사만으로 오늘까지의 지속을 추정하지 않는다.
  // 마지막 사건이 실제 쟁의행위를 확인하고, 중간 중단/전환이 없는 구간에서만 기간을 센다.
  if (last && strikeEvent(last)) {
    let start = last;
    for (let i = events.length - 2; i >= 0; i--) {
      const event = events[i];
      if (
        /중단|종료|철회|준법투쟁\s*전환|교섭\s*재개/.test(textOf(event)) ||
        ["S5", "S6", "S7"].includes(event.stage)
      )
        break;
      if (strikeEvent(event)) start = event;
    }
    const days = dayGap(start.date, last.date);
    if (days >= 14 && /지속|이어|계속|장기/.test(textOf(last))) {
      return state(
        days >= 30 ? "cry" : "crawl",
        `쟁의 지속 ${days}일 확인 · ${days >= 30 ? "엎드려 훌쩍" : "기어서 버티는 중"}`,
        { days },
      );
    }
  }
  if (rejected) {
    const after = events.filter(
      (e) => e.order > rejected.order && e.date >= rejected.date,
    );
    if (
      !after.some((e) =>
        /재교섭|재협상|교섭\s*재개|본교섭|실무교섭/.test(textOf(e)),
      )
    ) {
      return state("cry", "합의안 부결 · 털썩", {
        evidenceDate: rejected.date,
        evidence: textOf(rejected),
      });
    }
    if (input.stage === "S3" || input.stage === "S5")
      return state("trudge", "부결 후 재협상 · 다시 출발");
  }
  if (input.stage === "S4")
    return state(
      "stuck",
      last && strikeEvent(last)
        ? "쟁의행위 확인 · 버티는 중"
        : "교착·조정 · 잠시 멈춤",
    );
  if (input.stage === "S3") {
    const resumed = last && /재개|재교섭|재협상/.test(textOf(last));
    return state(
      resumed ? "rise" : "run",
      resumed ? "교섭 재개 · 다시 일어서기" : "본교섭 · 달리는 중",
    );
  }
  if (input.stage === "S2") return state("ready", "대표·교섭단위 정비");
  if (input.stage === "S1") return state("tie", "요구안 준비 · 신발 끈 묶기");
  if (input.stage === "S0") return state("wait", "미착수 확인 · 출발 대기");
  return base;
}

export function raceReplay(input: RaceInput, asOf: string) {
  const events = input.flowEvents
    .map((e, i) => ({ ...e, order: i }))
    .filter((e) => e.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order)
    .map((e, order) => ({ ...e, order }));
  return events
    .map((event, index) => {
      // 원본이 S5로 남은 부분 교섭단위 부결도 사건 자세로 재생한다. 단계는 보존한다.
      const partial = {
        stage: event.stage,
        flowEvents: events.slice(0, index + 1),
      };
      let state = deriveRaceState(partial, event.date);
      if (isAgreementRejection(event))
        state = {
          ...state,
          pose: "cry",
          caption: "합의안 부결 · 털썩",
          evidenceDate: event.date,
          evidence: textOf(event),
        };
      return { event, state };
    })
    .filter(
      (frame, index, all) =>
        index === 0 ||
        frame.state.pose !== all[index - 1].state.pose ||
        frame.event.stage !== all[index - 1].event.stage ||
        isAgreementRejection(frame.event),
    );
}
