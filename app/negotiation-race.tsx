"use client";

/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Named scroll region needs keyboard focus. */

import { useEffect, useMemo, useState } from "react";
import { Flag, Pause, Play, ArrowUpRight, RotateCcw } from "lucide-react";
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
    sub: "본교섭 · 옆길은 조정 구역",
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

// 좌표 자체가 자세다. 움직임을 꺼도 팔·다리 모양과 소품으로 상태가 읽힌다.
const poses: Record<
  RacePose,
  { head: [number, number]; body: string; arms: string; legs: string }
> = {
  unknown: {
    head: [46, 22],
    body: "M46 37 L46 55",
    arms: "M46 42 L31 49 L29 40 M46 42 L60 36 L67 25",
    legs: "M46 55 L36 73 M46 55 L56 73",
  },
  wait: {
    head: [46, 22],
    body: "M46 37 L46 55",
    arms: "M46 42 L32 53 M46 42 L60 53",
    legs: "M46 55 L38 73 M46 55 L54 73",
  },
  tie: {
    head: [54, 35],
    body: "M49 48 L38 57",
    arms: "M48 49 L60 60 L65 69 M48 49 L53 64 L65 69",
    legs: "M38 57 L29 69 L43 72 M38 57 L55 58 L65 72",
  },
  ready: {
    head: [60, 35],
    body: "M48 43 L32 54",
    arms: "M48 43 L62 58 L67 74 M48 43 L52 60 L54 74",
    legs: "M32 54 L20 67 L12 70 M32 54 L39 66 L31 74",
  },
  run: {
    head: [53, 20],
    body: "M48 35 L42 52",
    arms: "M47 39 L34 36 L28 24 M47 39 L60 49 L69 40",
    legs: "M42 52 L28 58 L17 48 M42 52 L56 62 L52 75",
  },
  stuck: {
    head: [46, 23],
    body: "M46 38 L46 55",
    arms: "M46 42 L30 46 L37 55 M46 42 L62 46 L55 55",
    legs: "M46 55 L34 73 M46 55 L58 73",
  },
  cry: {
    head: [63, 53],
    body: "M49 55 L29 58",
    arms: "M49 55 L61 68 L77 69 M49 55 L58 73 L73 73",
    legs: "M29 58 L19 70 L34 73 M29 58 L14 60 L9 73",
  },
  trudge: {
    head: [52, 28],
    body: "M47 42 L41 56",
    arms: "M45 45 L35 59 M45 45 L57 58",
    legs: "M41 56 L29 74 M41 56 L51 70 L62 73",
  },
  crawl: {
    head: [68, 42],
    body: "M54 50 L32 49",
    arms: "M54 50 L62 62 L71 72 M54 50 L48 64 L57 73",
    legs: "M32 49 L21 62 L29 73 M32 49 L14 54 L11 72",
  },
  rise: {
    head: [51, 28],
    body: "M46 42 L37 55",
    arms: "M45 45 L55 57 L50 64 M45 45 L28 50 L24 39",
    legs: "M37 55 L24 70 L36 73 M37 55 L52 59 L61 73",
  },
  careful: {
    head: [48, 22],
    body: "M46 37 L42 55",
    arms: "M46 42 L60 40 L63 49 M46 42 L55 52 L65 49",
    legs: "M42 55 L35 73 M42 55 L53 64 L62 69",
  },
  agree: {
    head: [49, 20],
    body: "M46 35 L40 53",
    arms: "M46 39 L59 31 L62 20 M46 39 L30 45 L22 35",
    legs: "M40 53 L26 61 L14 57 M40 53 L54 62 L51 75",
  },
  approved: {
    head: [46, 23],
    body: "M46 38 L46 55",
    arms: "M46 42 L31 30 L24 17 M46 42 L61 30 L68 14",
    legs: "M46 55 L34 73 M46 55 L58 73",
  },
  win: {
    head: [46, 19],
    body: "M46 34 L46 52",
    arms: "M46 38 L28 26 L20 12 M46 38 L64 26 L72 12",
    legs: "M46 52 L30 67 L20 62 M46 52 L61 67 L72 62",
  },
  rest: {
    head: [41, 31],
    body: "M41 46 L38 60",
    arms: "M41 49 L55 57 L64 49 M41 49 L27 57",
    legs: "M38 60 L56 61 L66 74 M38 60 L38 73 L52 73",
  },
  sleep: {
    head: [70, 52],
    body: "M55 58 L34 61",
    arms: "M53 58 L58 69 L74 69 M53 58 L46 68 L37 65",
    legs: "M34 61 L20 65 L8 62 M34 61 L23 73 L10 73",
  },
};
function Runner({ companyId, pose }: { companyId: string; pose: RacePose }) {
  const p = poses[pose];
  return (
    <svg
      viewBox="0 0 94 86"
      className={`race-runner pose-${pose}`}
      aria-hidden="true"
    >
      <ellipse
        cx="47"
        cy="78"
        rx="31"
        ry="3"
        fill="currentColor"
        opacity=".1"
      />
      {pose === "sleep" && (
        <rect x="62" y="65" width="26" height="9" rx="4" fill="#c8dfc4" />
      )}
      <g
        className="runner-body"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={p.body} />
        <path className="runner-arms" d={p.arms} />
        <path className="runner-legs" d={p.legs} />
        <circle
          cx={p.head[0]}
          cy={p.head[1]}
          r="15.5"
          fill="white"
          strokeWidth="1.4"
        />
        <image
          href={`/company-ci/${companyId}.png`}
          x={p.head[0] - 11}
          y={p.head[1] - 11}
          width="22"
          height="22"
          preserveAspectRatio="xMidYMid meet"
        />
      </g>
      {pose === "cry" && (
        <g className="runner-tears" fill="#58b8de">
          <path d="M78 51 q-6 8 0 9 q6-1 0-9" />
          <path d="M85 60 q-5 7 0 8 q5-1 0-8" />
        </g>
      )}
      {pose === "sleep" && (
        <text
          className="runner-zzz"
          x="62"
          y="27"
          fill="#658861"
          fontSize="13"
          fontWeight="800"
        >
          Zzz
        </text>
      )}
      {pose === "unknown" && (
        <text x="68" y="20" fill="#8995a0" fontSize="17" fontWeight="800">
          ?
        </text>
      )}
      {pose === "stuck" && (
        <text x="72" y="31" fill="#bd7842" fontSize="15">
          …
        </text>
      )}
      {(pose === "careful" || pose === "agree") && (
        <g
          transform={
            pose === "agree"
              ? "translate(57 6) rotate(8)"
              : "translate(58 38) rotate(-8)"
          }
        >
          <rect width="15" height="20" rx="2" fill="#fff9e2" stroke="#c7a457" />
          <path d="M3 6 h9 M3 10 h9 M3 14 h6" stroke="#c7a457" />
        </g>
      )}
      {pose === "approved" && (
        <text x="65" y="15" fill="#309575" fontSize="20" fontWeight="900">
          ✓
        </text>
      )}
      {pose === "win" && (
        <g fill="#dfa84e">
          <circle cx="12" cy="20" r="2" />
          <circle cx="80" cy="31" r="2" />
          <path d="M28 4 l2 5 M65 4 l-2 5" stroke="#dfa84e" strokeWidth="2" />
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
  const [paused, setPaused] = useState(false);
  const [activeId, setActiveId] = useState("posco");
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
  const zoneWidths: Record<string, number> = {
    unknown: 85,
    start: 100,
    ready: 105,
    race: 250,
    agreement: 150,
    approved: 200,
    finish: 350,
  };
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
        <p className="race-scroll-hint">
          좌우로 넘겨 전체 트랙 보기 → · 선수를 누르면 경과를 볼 수 있어요
        </p>
        {/* 키보드로도 가로 트랙을 스크롤할 수 있는 명명된 영역. */}
        <div
          className="race-scroll"
          role="region"
          aria-label={`${year}년 기업별 교섭 레이싱 트랙. 가로 스크롤 가능`}
          tabIndex={0}
        >
          <div
            className="race-track"
            style={{
              gridTemplateColumns: visibleZones
                .map(
                  (zone) =>
                    `minmax(${zoneWidths[zone.id]}px, ${zoneWidths[zone.id]}fr)`,
                )
                .join(" "),
              minWidth: visibleZones.reduce(
                (total, zone) => total + zoneWidths[zone.id],
                0,
              ),
            }}
          >
            {visibleZones.map((zone) => {
              const members = companies
                .filter((c) =>
                  zone.codes.includes(
                    c.companyId === active.companyId && replayStage
                      ? replayStage
                      : c.stage,
                  ),
                )
                .sort((a, b) => a.companyId.localeCompare(b.companyId));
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
                          {stage === "S4" && (
                            <span className="race-adjustment-tag">
                              조정 구역
                            </span>
                          )}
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
