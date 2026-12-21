"use client";

/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Named scroll region needs keyboard focus. */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Flag,
  Pause,
  Play,
  ArrowUpRight,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  deriveRaceState,
  raceReplay,
  type RaceEvent,
  type RacePose,
  type RaceState,
} from "./race-state";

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
  return (
    <svg
      viewBox="0 0 160 160"
      className={`race-runner pose-${pose}`}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={`ci-head-${companyId}`} clipPathUnits="userSpaceOnUse">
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
          clipPath={`url(#ci-head-${companyId})`}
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
  onSelect,
}: {
  companies: RaceCompany[];
  year: number;
  asOf: string;
  onSelect: (companyId: string) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const [paused, setPaused] = useState(false);
  const [activeId, setActiveId] = useState("samsung-biologics");
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const active =
    companies.find((c) => c.companyId === activeId) ?? companies[0];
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
  }, [replayIndex, frames.length, paused]);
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
  // 재생으로 선수가 뒤로 돌아가도 같은 수평 트랙에서 계속 따라간다.
  useEffect(() => {
    if (replayIndex !== null)
      selectedRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "center",
      });
  }, [replayIndex]);
  const moveTrack = (direction: number) =>
    trackRef.current?.scrollBy({
      left: direction * trackRef.current.clientWidth * 0.75,
      behavior: "smooth",
    });
  const counts = {
    finish: companies.filter((c) => c.stage === "S7").length,
    rejected: [...states.values()].filter((s) => s.rejectionCount > 0).length,
  };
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
            <p className="race-description">
              한 번에 도착한 회사도, 다시 출발한 회사도. 선수들의 자세에 올해의
              이야기가 담겨 있습니다.
            </p>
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
          <span>
            <b>{companies.length}</b>개 기업 출전
          </span>
          <span>
            <b>{counts.finish}</b>개 기업 체결
          </span>
          <span>
            <b>{counts.rejected}</b>개 기업 합의안 부결 이력
          </span>
          <span className="race-asof">
            {year}년 교섭 · 기준 {asOf}
          </span>
        </div>
        {frame && (
          <p className="race-playback-note">
            {shortName(active.name)} 경과 재생 중 · {frame.event.date} 당시 모습
            · 다른 선수는 현재 위치
          </p>
        )}
        <div className="race-track-toolbar">
          <nav className="race-stage-jumps" aria-label="레이스 구간 바로 보기">
            {visibleZones.map((zone) => (
              <button
                type="button"
                key={zone.id}
                onClick={() => {
                  const region = trackRef.current;
                  const target = region?.querySelector<HTMLElement>(
                    `.zone-${zone.id}`,
                  );
                  if (region && target)
                    region.scrollTo({
                      left: target.offsetLeft,
                      behavior: "smooth",
                    });
                }}
              >
                {zone.title}
                <span>
                  {companies.filter((c) => zone.codes.includes(c.stage)).length}
                </span>
              </button>
            ))}
          </nav>
          <div className="race-pan-buttons">
            <button
              type="button"
              aria-label="트랙 왼쪽 보기"
              onClick={() => moveTrack(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              aria-label="트랙 오른쪽 보기"
              onClick={() => moveTrack(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <p className="race-scroll-hint">
          모두 같은 지면 위에 있습니다 · 좌우로 움직이거나 구간 이름을 눌러
          살펴보세요
        </p>
        {/* 키보드로도 가로 트랙을 스크롤할 수 있는 명명된 영역. */}
        <div
          className="race-scroll"
          ref={trackRef}
          role="region"
          aria-label={`${year}년 기업별 교섭 레이싱 트랙. 가로 스크롤 가능`}
          tabIndex={0}
        >
          <div className="race-track">
            {visibleZones.map((zone) => {
              const members = companies
                .filter((c) =>
                  zone.codes.includes(
                    c.companyId === active.companyId && replayStage
                      ? replayStage
                      : c.stage,
                  ),
                )
                .sort(
                  (a, b) =>
                    a.stage.localeCompare(b.stage) ||
                    a.companyId.localeCompare(b.companyId),
                );
              return (
                <div key={zone.id} className={`race-zone zone-${zone.id}`}>
                  <div className="race-zone-header">
                    <span>{zone.tag}</span>
                    <strong>{zone.title}</strong>
                    <small>{zone.sub}</small>
                    <b>{members.length}</b>
                  </div>
                  <div className="race-zone-runners">
                    {members.map((company) => {
                      const selected = company.companyId === active.companyId;
                      const state =
                        selected && frame
                          ? frame.state
                          : states.get(company.companyId)!;
                      const stage =
                        selected && replayStage ? replayStage : company.stage;
                      return (
                        <button
                          key={company.companyId}
                          ref={selected ? selectedRef : undefined}
                          type="button"
                          className={`race-athlete ${selected ? "is-selected" : ""} ${stage === "S4" ? "in-adjustment" : ""}`}
                          aria-pressed={selected}
                          aria-label={`${shortName(company.name)} · ${stage} · ${state.caption}`}
                          title={`${shortName(company.name)} · ${state.caption}`}
                          onClick={() => {
                            setActiveId(company.companyId);
                            setReplayIndex(null);
                          }}
                        >
                          <Runner
                            companyId={company.companyId}
                            pose={state.pose}
                          />
                          <strong>{shortName(company.name)}</strong>
                          <span className="race-athlete-caption">
                            {state.caption}
                          </span>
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
                    {members.length === 0 && (
                      <span className="race-empty">—</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="race-inspector" aria-live="polite">
          <div className="race-inspector-main">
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
            <button type="button" onClick={() => onSelect(active.companyId)}>
              교섭 상세 <ArrowUpRight size={14} />
            </button>
          </div>
          <p className="race-evidence">
            {frame
              ? `${frame.event.date} · ${frame.event.label} — ${frame.event.summary ?? ""}`
              : shown?.evidence}
          </p>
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
        <details className="race-legend">
          <summary>자세 읽는 법 · 연출 기준</summary>
          <p>
            달리기 = 본교섭 · 털썩/눈물 = 합의안 부결 · 터덜터덜 = 부결 후
            재교섭 · 합의안을 꼭 안기 = 재잠정합의 · 만세 = 가결/체결 · 낮잠 =
            체결 확인 후 30일 이상
          </p>
          <p>
            기어가기(14일)·엎드려 울기(30일)는 실제 쟁의행위의 지속이 마지막
            사건에서 확인된 구간에만 적용합니다. 오래된 기사나 투표 가결만으로
            쟁의 지속을 추정하지 않습니다. ↶는 합의안 부결 이력입니다.
          </p>
        </details>
        <p className="race-footnote">
          위치는 확인된 교섭 단계, 자세는 확인된 사건의 의인화입니다.
          거리·속도는 진행률이나 성과 순위가 아니며, 단계는 되돌아가거나 건너뛸
          수 있습니다. CI는 기업 식별용입니다.
        </p>
      </div>
    </section>
  );
}
