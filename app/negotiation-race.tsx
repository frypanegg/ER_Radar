"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import { Flag, Pause, Play, ArrowUpRight, RotateCcw } from "lucide-react";
import {
  deriveRaceState,
  raceReplay,
  type RaceEvent,
  type RacePose,
  type RaceState,
} from "./race-state";

import {
  compareRaceRunners,
  orderedRaceEvents,
  raceCompanyNameParts,
  stageArrivalDate,
} from "./race-layout";

export type RaceCompany = {
  companyId: string;
  name: string;
  stage: string;
  flowEvents: RaceEvent[];
  verifiedAt: string;
};
const zones = [
  {
    id: "unknown",
    codes: ["U"],
    title: "현황 확인석",
    sub: "미확인",
    tag: "?",
  },
  {
    id: "start",
    codes: ["S0", "S1"],
    title: "출발 준비",
    sub: "미착수 · 요구안",
    tag: "S0–1",
  },
  {
    id: "ready",
    codes: ["S2"],
    title: "스타팅 블록",
    sub: "대표·단위 정비",
    tag: "S2",
  },
  {
    id: "race",
    codes: ["S3", "S4"],
    title: "교섭 트랙",
    sub: "본교섭 · 교착·조정",
    tag: "S3 / S4",
  },
  {
    id: "agreement",
    codes: ["S5"],
    title: "잠정합의",
    sub: "아직 결승선 앞",
    tag: "S5",
  },
  {
    id: "approved",
    codes: ["S6"],
    title: "합의안 가결",
    sub: "체결 확인 대기",
    tag: "S6",
  },
  {
    id: "finish",
    codes: ["S7"],
    title: "체결 라운지",
    sub: "먼저 끝난 회사는 낮잠 중",
    tag: "FINISH",
  },
];
const shortName = (name: string) =>
  name.replace(/주식회사|\(주\)|㈜/g, "").trim();

// 큰 관절 각도와 다른 무게중심으로 정지 화면에서도 자세를 구분한다.
const poses: Record<
  RacePose,
  { head: [number, number]; body: string; arms: string; legs: string }
> = {
  unknown: {
    head: [79, 37],
    body: "M79 59 L79 101",
    arms: "M79 71 L51 89 L43 68 M79 71 L105 54 L116 32",
    legs: "M79 101 L60 140 M79 101 L96 140",
  },
  wait: {
    head: [79, 35],
    body: "M79 57 L79 101",
    arms: "M79 71 L55 101 M79 71 L103 101",
    legs: "M79 101 L64 140 M79 101 L94 140",
  },
  tie: {
    head: [91, 77],
    body: "M74 91 L49 109",
    arms: "M75 94 L99 117 L111 134 M75 94 L85 120 L111 134",
    legs: "M49 109 L31 135 L57 140 M49 109 L84 108 L107 140",
  },
  ready: {
    head: [113, 72],
    body: "M91 84 L53 100",
    arms: "M91 84 L112 111 L123 140 M91 84 L96 113 L99 140",
    legs: "M53 100 L29 126 L13 132 M53 100 L67 126 L52 140",
  },
  run: {
    head: [101, 34],
    body: "M89 55 L69 94",
    arms: "M84 64 L55 51 L50 26 M84 64 L112 87 L136 62",
    legs: "M69 94 L39 110 L15 90 M69 94 L103 110 L92 140",
  },
  stuck: {
    head: [66, 70],
    body: "M68 92 L72 119",
    arms: "M68 98 L100 98 L104 118 M68 98 L43 116 L62 121",
    legs: "M72 119 L108 118 L126 140 M72 119 L61 140 L88 140",
  },
  cry: {
    head: [118, 114],
    body: "M96 118 Q70 76 44 109",
    arms: "M94 119 L108 138 L145 138 M94 119 L111 100 L132 113",
    legs: "M44 109 L50 138 L14 138 M44 109 L28 128 L7 128",
  },
  trudge: {
    head: [93, 54],
    body: "M78 75 L64 104",
    arms: "M75 82 L48 111 M75 82 L96 112",
    legs: "M64 104 L44 140 L29 140 M64 104 L86 133 L108 140",
  },
  crawl: {
    head: [125, 68],
    body: "M103 89 L54 87",
    arms: "M103 89 L119 111 L121 140 M103 89 L89 113 L97 140",
    legs: "M54 87 L34 116 L51 140 M54 87 L20 100 L14 140",
  },
  rise: {
    head: [93, 56],
    body: "M80 76 L61 104",
    arms: "M79 85 L102 103 L93 116 M79 85 L47 84 L37 61",
    legs: "M61 104 L35 136 L57 140 M61 104 L94 111 L112 140",
  },
  careful: {
    head: [79, 39],
    body: "M79 61 L72 104",
    arms: "M78 74 L104 69 L109 91 M78 74 L92 99 L113 93",
    legs: "M72 104 L61 140 M72 104 L94 122 L112 132",
  },
  agree: {
    head: [86, 32],
    body: "M78 54 L62 93",
    arms: "M76 65 L108 45 L118 18 M76 65 L45 78 L28 57",
    legs: "M62 93 L34 116 L12 108 M62 93 L94 113 L84 140",
  },
  approved: {
    head: [80, 40],
    body: "M80 62 L80 102",
    arms: "M80 74 L51 50 L39 25 M80 74 L111 47 L124 18",
    legs: "M80 102 L58 140 M80 102 L103 140",
  },
  win: {
    head: [80, 31],
    body: "M80 53 L80 94",
    arms: "M80 65 L47 36 L33 11 M80 65 L114 36 L128 11",
    legs: "M80 94 L48 124 L25 113 M80 94 L112 124 L136 113",
  },
  rest: {
    head: [56, 73],
    body: "M60 95 L67 119",
    arms: "M62 101 L95 111 L108 87 M62 101 L38 115",
    legs: "M67 119 L102 117 L126 140 M67 119 L61 140 L86 140",
  },
  sleep: {
    head: [123, 114],
    body: "M100 123 L60 124",
    arms: "M100 123 L117 135 L145 135 M100 123 L82 134 L67 129",
    legs: "M60 124 L35 132 L8 132 M60 124 L36 140 L10 140",
  },
};
function Runner({ companyId, pose }: { companyId: string; pose: RacePose }) {
  const p = poses[pose];
  const headClip = useId();
  return (
    <svg
      viewBox="0 0 160 160"
      className={`race-runner pose-${pose}`}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={`ci-head-${headClip}`} clipPathUnits="userSpaceOnUse">
          <circle cx={p.head[0]} cy={p.head[1]} r="18.5" />
        </clipPath>
      </defs>
      <ellipse
        cx="80"
        cy="146"
        rx="65"
        ry="4"
        fill="currentColor"
        opacity=".09"
      />
      {pose === "sleep" && (
        <>
          <rect
            x="106"
            y="133"
            width="47"
            height="14"
            rx="7"
            fill="#fff9e9"
            stroke="#a9bd9c"
            strokeWidth="2"
          />
          <path
            d="M16 145 H102"
            stroke="#b1c5a5"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </>
      )}
      {pose === "cry" && (
        <ellipse cx="135" cy="144" rx="19" ry="3" fill="#88cde6" opacity=".6" />
      )}
      {(pose === "run" || pose === "agree") && (
        <g
          className="runner-speed"
          stroke="#9cae9a"
          strokeWidth="3"
          strokeLinecap="round"
        >
          <path d="M14 48 H33 M7 60 H25 M15 72 H31" />
        </g>
      )}
      <g
        className="runner-body"
        fill="none"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={p.body} />
        <path className="runner-arms" d={p.arms} />
        <path className="runner-legs" d={p.legs} />
        <circle
          cx={p.head[0]}
          cy={p.head[1]}
          r="21"
          fill="white"
          strokeWidth="2.4"
        />
        <image
          href={`/company-ci/${companyId}.png`}
          x={p.head[0] - 16}
          y={p.head[1] - 16}
          width="32"
          height="32"
          preserveAspectRatio="xMidYMid meet"
          clipPath={`url(#ci-head-${headClip})`}
        />
      </g>
      {pose === "cry" && (
        <g className="runner-tears" fill="#42a9d1">
          <path d="M143 112 q-7 11 0 12 q7-1 0-12" />
          <path d="M150 125 q-5 8 0 9 q5-1 0-9" />
        </g>
      )}
      {pose === "sleep" && (
        <text
          className="runner-zzz"
          x="111"
          y="73"
          fill="#658861"
          fontSize="23"
          fontWeight="900"
        >
          Zzz
        </text>
      )}
      {pose === "unknown" && (
        <text x="120" y="30" fill="#8995a0" fontSize="24" fontWeight="800">
          ?
        </text>
      )}
      {pose === "stuck" && (
        <text x="105" y="69" fill="#bd7842" fontSize="24" fontWeight="800">
          …
        </text>
      )}
      {(pose === "careful" || pose === "agree") && (
        <g
          transform={
            pose === "agree"
              ? "translate(111 5) rotate(8)"
              : "translate(100 68) rotate(-8)"
          }
        >
          <rect
            width="26"
            height="34"
            rx="3"
            fill="#fff3ce"
            stroke="#bf9441"
            strokeWidth="2"
          />
          <path
            d="M6 10 h14 M6 17 h14 M6 24 h10"
            stroke="#bf9441"
            strokeWidth="2"
          />
        </g>
      )}
      {pose === "approved" && (
        <text x="118" y="25" fill="#309575" fontSize="30" fontWeight="900">
          ✓
        </text>
      )}
      {pose === "win" && (
        <g fill="#dfa84e">
          <circle cx="14" cy="32" r="3" />
          <circle cx="147" cy="50" r="3" />
          <path d="M51 8 l4 8 M111 8 l-4 8" stroke="#dfa84e" strokeWidth="3" />
        </g>
      )}
    </svg>
  );
}

export function NegotiationRace({
  companies,
  year,
  asOf,
  selectedCompanyId,
  onSelect,
  onOpenDetails,
}: {
  companies: RaceCompany[];
  year: number;
  asOf: string;
  selectedCompanyId: string;
  onSelect: (companyId: string) => void;
  onOpenDetails: () => void;
}) {
  const [paused, setPaused] = useState(false);
  const active =
    companies.find((c) => c.companyId === selectedCompanyId) ?? companies[0];
  const [replay, setReplay] = useState<{
    companyId: string;
    year: number;
    index: number;
  } | null>(null);
  // 선택은 부모 URL 상태만 공유한다. 다른 회사·다른 연도의 재생은 이어 붙이지 않는다.
  const replayIndex =
    replay?.companyId === active?.companyId && replay?.year === year
      ? replay.index
      : null;
  const activeCompanyId = active?.companyId;
  if (
    replay &&
    (replay.companyId !== activeCompanyId || replay.year !== year)
  ) {
    setReplay(null);
  }
  const setReplayIndex = useCallback(
    (index: number | null) => {
      setReplay(
        index === null || !activeCompanyId
          ? null
          : { companyId: activeCompanyId, year, index },
      );
    },
    [activeCompanyId, year],
  );
  const states = useMemo(
    () =>
      new Map(companies.map((c) => [c.companyId, deriveRaceState(c, asOf)])),
    [companies, asOf],
  );
  const frames = useMemo(
    () => (active ? raceReplay(active, asOf) : []),
    [active, asOf],
  );
  const playing = replayIndex !== null;
  useEffect(() => {
    if (replayIndex === null || paused) return;
    const timer = setTimeout(
      () =>
        setReplayIndex(
          replayIndex + 1 < frames.length ? replayIndex + 1 : null,
        ),
      1900,
    );
    return () => clearTimeout(timer);
  }, [replayIndex, frames.length, paused, setReplayIndex]);
  // 연도/데이터가 바뀌면 재생 프레임이 유효할 때만 사용한다.
  const frame = replayIndex !== null ? frames[replayIndex] : null;
  const current = active ? states.get(active.companyId) : null;
  const shown: RaceState | null | undefined = frame?.state ?? current;
  const replayStage = frame?.event.stage;
  const visibleZones = zones.filter(
    (zone) =>
      companies.some((c) => zone.codes.includes(c.stage)) ||
      (replayStage && zone.codes.includes(replayStage)),
  );
  const displayCompanies = companies.map((company) =>
    company.companyId === active?.companyId && frame
      ? {
          ...company,
          stage: frame.event.stage,
          flowEvents: orderedRaceEvents(company.flowEvents, asOf).slice(
            0,
            frame.event.order + 1,
          ),
        }
      : company,
  );
  const raceCompanies = visibleZones.flatMap((zone) =>
    displayCompanies
      .filter((company) => zone.codes.includes(company.stage))
      .sort((a, b) => compareRaceRunners(a, b, asOf)),
  );
  const firstFinished = raceCompanies.findIndex(
    (company) =>
      (company.companyId === active?.companyId && replayStage
        ? replayStage
        : company.stage) === "S7",
  );
  if (!active) return null;
  return (
    <section
      className={`negotiation-race ${paused ? "race-paused" : ""}`}
      aria-labelledby="race-title"
    >
      <div className="container">
        <div className="race-heading">
          <div>
            <p className="race-eyebrow">
              <Flag size={13} /> {year} BARGAINING RACE
            </p>
            <h2 id="race-title">올해 교섭, 어디까지 달렸을까?</h2>
          </div>
          <button
            className="race-motion-button"
            type="button"
            aria-pressed={paused}
            onClick={() => setPaused((v) => !v)}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? "움직임 켜기" : "움직임 끄기"}
          </button>
        </div>
        <div className="race-scoreboard">
          <span className="race-asof">
            {year} · {asOf}
          </span>
        </div>
        <div
          className="race-stage-summary"
          role="list"
          aria-label="교섭 구간별 기업 수"
        >
          {visibleZones.map((zone) => (
            <span key={zone.id} role="listitem">
              {zone.title}
              <b>
                {companies.filter((c) => zone.codes.includes(c.stage)).length}
              </b>
            </span>
          ))}
        </div>

        <div
          className="race-scroll"
          role="group"
          aria-label={`${year}년 전체 기업 교섭 트랙`}
        >
          <div
            className="race-track"
            style={{ "--race-columns": companies.length } as CSSProperties}
          >
            {raceCompanies.map((company, index) => {
              const selected = company.companyId === active.companyId;
              const state =
                selected && frame
                  ? frame.state
                  : states.get(company.companyId)!;
              const stage =
                selected && replayStage ? replayStage : company.stage;
              const finished = stage === "S7";
              const finishIndex = index - firstFinished;
              const mobileFinishIndex =
                (index % 8) -
                (Math.floor(index / 8) === Math.floor(firstFinished / 8)
                  ? firstFinished % 8
                  : 0);
              const finishMarker =
                finished && (finishIndex === 0 || index % 8 === 0);
              return (
                <button
                  key={company.companyId}
                  type="button"
                  style={
                    finished
                      ? ({
                          "--finish-left": `${50 - finishIndex * 100}%`,
                          "--finish-shift": `${finishIndex * 9}px`,
                          "--finish-mobile-left": `${50 - mobileFinishIndex * 100}%`,
                          "--finish-mobile-shift": `${mobileFinishIndex * 9}px`,
                        } as CSSProperties)
                      : undefined
                  }
                  className={`race-athlete ${finished ? "is-finished" : ""} ${selected ? "is-selected" : ""} ${stage === "S4" ? "in-adjustment" : ""} ${index % 2 === 0 ? "name-above" : "name-below"}`}
                  data-arrival-date={
                    stageArrivalDate(company, asOf) ?? undefined
                  }
                  aria-pressed={selected}
                  aria-label={`${shortName(company.name)} · ${stage} · ${state.caption}`}
                  title={`${shortName(company.name)} · ${state.caption}`}
                  onClick={() => {
                    setReplayIndex(null);
                    onSelect(company.companyId);
                  }}
                >
                  {finishMarker && (
                    <svg
                      className={`race-finish-ribbon ${finishIndex > 0 ? "mobile-finish-marker" : ""}`}
                      viewBox="0 0 28 54"
                      aria-hidden="true"
                    >
                      <path
                        d="M3 53 V7 M25 53 V3"
                        stroke="#819277"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                      <path
                        d="M3 20 Q13 27 25 16 L25 23 Q13 34 3 27 Z"
                        fill="#ce6461"
                      />
                      <path
                        d="M7 22 L10 29 M16 23 L19 26"
                        stroke="#fff4e7"
                        strokeWidth="2"
                      />
                    </svg>
                  )}
                  <Runner companyId={company.companyId} pose={state.pose} />
                  <strong>
                    {raceCompanyNameParts(company.companyId, company.name).map(
                      (part, partIndex) => (
                        <Fragment key={partIndex}>
                          {partIndex > 0 && <wbr />}
                          <span className="race-name-part">{part}</span>
                        </Fragment>
                      ),
                    )}
                  </strong>
                  <span className="race-athlete-caption">{state.caption}</span>
                  {state.rejectionCount > 0 && (
                    <span
                      className="race-history-dot"
                      title={`합의안 부결 ${state.rejectionCount}회 이력`}
                    >
                      ↶{state.rejectionCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="race-inspector" aria-live="polite">
          <div className="race-inspector-main">
            <span className="race-selected-pose">
              <Runner
                companyId={active.companyId}
                pose={shown?.pose ?? "unknown"}
              />
            </span>
            <div className="race-selected-copy">
              <span className="race-live-tag">
                {frame ? "경과 재생" : "현재 모습"}
              </span>
              <strong>{shortName(active.name)}</strong>
              <span>{shown?.caption}</span>
              <small>
                {shown?.evidenceDate
                  ? `${shown.evidenceDate} 확인`
                  : "근거 확인 중"}
              </small>
            </div>
          </div>
          <div className="race-inspector-actions">
            <button
              type="button"
              disabled={frames.length === 0}
              onClick={() => {
                setReplayIndex(playing ? null : 0);
                if (!playing) setPaused(false);
              }}
            >
              {playing ? <Pause size={14} /> : <RotateCcw size={14} />}
              {playing ? "재생 종료" : "올해 경과 재생"}
            </button>
            <button type="button" onClick={onOpenDetails}>
              교섭 상세 <ArrowUpRight size={14} />
            </button>
          </div>
          {frame && (
            <div
              className="race-replay-progress"
              aria-label={`${replayIndex! + 1}/${frames.length} 사건`}
            >
              <span
                style={{
                  width: `${((replayIndex! + 1) / frames.length) * 100}%`,
                }}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
