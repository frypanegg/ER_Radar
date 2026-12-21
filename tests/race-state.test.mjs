import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  deriveRaceState,
  raceReplay,
  isAgreementRejection,
} from "../app/race-state.ts";
const e = (date, stage, label, summary = "") => ({
  date,
  stage,
  label,
  summary,
});
const derive = (stage, events, asOf = "2026-12-21") =>
  deriveRaceState({ stage, flowEvents: events }, asOf);

test("합의안 부결 후 재교섭과 재합의는 서로 다른 자세이며 원본 단계를 바꾸지 않는다", () => {
  const events = [
    e("2026-08-01", "S5", "잠정합의"),
    e("2026-08-05", "S3", "잠정합의안 부결"),
    e("2026-08-07", "S3", "재교섭 개시"),
    e("2026-08-20", "S5", "두 번째 잠정합의", "부결 15일 만에 다시 잠정합의"),
  ];
  assert.equal(derive("S3", events.slice(0, 2)).pose, "cry");
  assert.equal(derive("S3", events.slice(0, 3)).pose, "trudge");
  assert.equal(derive("S5", events).pose, "careful");
  assert.equal(derive("S5", events).rejectionCount, 1);
  assert.deepEqual(
    raceReplay({ stage: "S5", flowEvents: events }, "2026-12-21").map(
      (f) => f.state.pose,
    ),
    ["agree", "cry", "trudge", "careful"],
  );
  assert.equal(events[1].stage, "S3");
});

test("쟁의행위 투표 부결·파업 예고·오래된 개시만으로 장기 파업 연출을 만들지 않는다", () => {
  assert.equal(
    isAgreementRejection(e("2026-08-01", "S4", "쟁의행위 찬반투표 부결")),
    false,
  );
  for (const label of [
    "총파업 예고",
    "쟁의행위 찬반투표 가결",
    "부분파업 개시",
    "총파업을 피했다",
  ]) {
    assert.ok(
      !["crawl", "cry"].includes(
        derive("S4", [e("2026-08-01", "S4", label)]).pose,
      ),
      label,
    );
  }
});

test("마지막 지속 확인일까지의 쟁의 구간에만 14일·30일 자세를 적용한다", () => {
  const events = [
    e("2026-08-01", "S4", "부분파업 개시"),
    e("2026-08-18", "S4", "부분파업 지속"),
  ];
  assert.equal(derive("S4", events).pose, "crawl");
  const thirty = [
    ...events,
    e("2026-09-03", "S4", "파업 장기화", "전면파업을 계속 진행하고 있다"),
  ];
  assert.equal(derive("S4", thirty).pose, "cry");
  assert.equal(derive("S4", thirty).days, 33);
  assert.equal(
    derive("S3", [...thirty, e("2026-09-05", "S3", "교섭 재개")]).pose,
    "rise",
  );
  // 중단 이후의 새 쟁의 구간은 과거 개시일부터 세지 않는다.
  assert.equal(
    derive("S4", [
      ...thirty,
      e("2026-09-05", "S3", "파업 중단·교섭 재개"),
      e("2026-10-01", "S4", "부분파업 개시"),
      e("2026-10-04", "S4", "부분파업 지속"),
    ]).pose,
    "stuck",
  );
});

test("가결에 낮잠을 적용하지 않고 체결 확인 근거가 있어야 경과일을 표시한다", () => {
  assert.equal(derive("S6", [e("2026-05-01", "S6", "가결")]).pose, "approved");
  assert.equal(derive("S7", []).pose, "rest");
  assert.equal(derive("S7", [e("2026-12-20", "S7", "체결")]).pose, "win");
  assert.equal(derive("S7", [e("2026-10-01", "S7", "체결")]).pose, "sleep");
});

test("같은 날 합의→부결→재교섭 순서를 유지하고 미래 사건은 제외한다", () => {
  const events = [
    e("2026-08-01", "S5", "잠정합의"),
    e("2026-08-01", "S3", "잠정합의안 부결"),
    e("2026-08-01", "S3", "재교섭 개시"),
    e("2027-01-01", "S7", "체결"),
  ];
  assert.deepEqual(
    raceReplay({ stage: "S3", flowEvents: events }, "2026-12-21").map(
      (f) => f.state.pose,
    ),
    ["agree", "cry", "trudge"],
  );
});

test("실제 포스코·금호타이어의 재합의와 SK하이닉스 부분 부결을 재생한다", async () => {
  const seed = JSON.parse(
    await readFile(
      new URL("../data/current-2026-fact-seed.json", import.meta.url),
    ),
  );
  for (const id of ["posco", "kumho-tire", "sk-hynix"]) {
    const record = seed.records.find((r) => r.companyId === id);
    const frames = raceReplay(record, "2026-12-21");
    assert.ok(
      frames.some((f) => f.state.pose === "cry"),
      id,
    );
    assert.ok(
      frames.some((f) => f.state.pose === "careful"),
      id,
    );
    assert.equal(deriveRaceState(record, "2026-12-21").rejectionCount, 1, id);
  }
});
