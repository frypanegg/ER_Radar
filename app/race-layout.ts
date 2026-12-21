import type { RaceEvent } from "./race-state";

export type RaceSortInput = {
  companyId: string;
  stage: string;
  flowEvents: RaceEvent[];
};
export function orderedRaceEvents(events: RaceEvent[], asOf: string) {
  return events
    .map((event, order) => ({ ...event, order }))
    .filter((event) => event.date <= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
}
/** 현재 단계의 마지막 연속 구간만 사용. 재교섭 이전 도달일·기사 갱신일은 쓰지 않는다. */
export function stageArrivalDate(
  input: RaceSortInput,
  asOf: string,
): string | null {
  if (input.stage === "U") return null;
  const events = orderedRaceEvents(input.flowEvents, asOf);
  if (events.at(-1)?.stage !== input.stage) return null;
  let index = events.length - 1;
  while (index > 0 && events[index - 1].stage === input.stage) index--;
  return events[index]?.date ?? null;
}
/** 왼쪽부터 단계순. 같은 단계는 늦게 도달한 기업→먼저 도달한 기업. 날짜 미확인은 왼쪽. */
export function compareRaceRunners(
  a: RaceSortInput,
  b: RaceSortInput,
  asOf: string,
) {
  const rank = (stage: string) => (stage === "U" ? -1 : Number(stage.slice(1)));
  const stageOrder = rank(a.stage) - rank(b.stage);
  if (stageOrder) return stageOrder;
  const left = stageArrivalDate(a, asOf);
  const right = stageArrivalDate(b, asOf);
  if (left !== right) {
    if (!left) return -1;
    if (!right) return 1;
    return right.localeCompare(left);
  }
  return a.companyId.localeCompare(b.companyId);
}

const nameParts: Record<string, string[]> = {
  "samsung-biologics": ["삼성", "바이오", "로직스"],
  "samsung-electronics": ["삼성", "전자"],
  "hd-hyundai-heavy-industries": ["HD현대", "중공업"],
  "doosan-enerbility": ["두산", "에너", "빌리티"],
  "seoul-metro": ["서울", "교통공사"],
  "hyundai-motor": ["현대", "자동차"],
  "hyundai-mobis": ["현대", "모비스"],
  "hyundai-steel": ["현대", "제철"],
  "hanwha-ocean": ["한화", "오션"],
  "sk-hynix": ["SK", "하이닉스"],
  "lg-electronics": ["엘지", "전자"],
  "lg-display": ["엘지", "디스플레이"],
  "lg-uplus": ["엘지", "유플러스"],
  "lg-chem": ["엘지", "화학"],
  "kb-kookmin-bank": ["국민", "은행"],
  "shinhan-bank": ["신한", "은행"],
  "kumho-tire": ["금호", "타이어"],
  "korean-air": ["대한", "항공"],
  "gm-korea": ["한국", "지엠"],
  korail: ["한국", "철도공사"],
};
export function raceCompanyNameParts(companyId: string, name: string) {
  const plain = name.replace(/주식회사|\(주\)|㈜/g, "").trim();
  const parts = nameParts[companyId];
  if (!parts) return [plain];
  const displayed = parts.map((part) =>
    part === "엘지" && plain.startsWith("LG") ? "LG" : part,
  );
  return displayed.join("") === plain ? displayed : [plain];
}
