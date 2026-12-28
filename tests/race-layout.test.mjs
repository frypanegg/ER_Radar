import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  compareRaceRunners,
  stageArrivalDate,
  raceCompanyNameParts,
} from "../app/race-layout.ts";
const event = (date, stage) => ({ date, stage, label: stage });
const item = (companyId, stage, flowEvents = []) => ({
  companyId,
  stage,
  flowEvents,
});
const asOf = "2026-12-21";
test("같은 단계에 먼저 도달한 기업이 오른쪽에 선다", () => {
  const rows = [
    item("early", "S7", [event("2026-04-01", "S7")]),
    item("late", "S7", [event("2026-12-01", "S7")]),
    item("middle", "S7", [event("2026-08-01", "S7")]),
  ];
  assert.deepEqual(
    rows.sort((a, b) => compareRaceRunners(a, b, asOf)).map((r) => r.companyId),
    ["late", "middle", "early"],
  );
});
test("부결 복귀 후 재도달일을 쓰고 후속 기사의 날짜는 진입일로 쓰지 않는다", () => {
  const row = item("again", "S5", [
    event("2026-06-01", "S5"),
    event("2026-06-05", "S3"),
    event("2026-10-01", "S5"),
    event("2026-10-20", "S5"),
  ]);
  assert.equal(stageArrivalDate(row, asOf), "2026-10-01");
});
test("단계 순서 우선, 날짜 미확인은 왼쪽, 미래 사건과 불일치 단계는 추정하지 않는다", () => {
  assert.ok(
    compareRaceRunners(item("late-stage", "S6"), item("finished", "S7"), asOf) <
      0,
  );
  assert.ok(
    compareRaceRunners(
      item("unknown", "S7"),
      item("dated", "S7", [event("2026-04-01", "S7")]),
      asOf,
    ) < 0,
  );
  assert.equal(
    stageArrivalDate(item("future", "S7", [event("2027-01-01", "S7")]), asOf),
    null,
  );
  assert.equal(
    stageArrivalDate(item("mismatch", "S7", [event("2026-04-01", "S6")]), asOf),
    null,
  );
  assert.equal(
    stageArrivalDate(
      item("same-day", "S3", [
        event("2026-04-01", "S5"),
        event("2026-04-01", "S3"),
      ]),
      asOf,
    ),
    "2026-04-01",
  );
});
test("실제 체결 기업은 현재 자료의 진입일 순서로 정렬하며 사명은 보존한다", async () => {
  const data = JSON.parse(
    await readFile(
      new URL("../data/current-2026-fact-seed.json", import.meta.url),
    ),
  );
  const dataAsOf = data.asOf;
  assert.match(dataAsOf, /^\d{4}-\d{2}-\d{2}$/);
  const rows = data.records
    .filter((r) => r.stage === "S7")
    .sort((a, b) => compareRaceRunners(a, b, dataAsOf));
  const arrivals = rows.map((row) => stageArrivalDate(row, dataAsOf));
  const knownDates = arrivals.filter((date) => date !== null);
  assert.deepEqual(knownDates, [...knownDates].sort().reverse());
  const firstKnown = arrivals.findIndex((date) => date !== null);
  if (firstKnown !== -1)
    assert.ok(arrivals.slice(firstKnown).every((date) => date !== null));
  for (const record of data.records) {
    const plain = record.companyLegalName
      .replace(/주식회사|\(주\)|㈜/g, "")
      .trim();
    assert.equal(
      raceCompanyNameParts(record.companyId, record.companyLegalName).join(""),
      plain,
    );
  }
  assert.deepEqual(raceCompanyNameParts("seoul-metro", "서울교통공사"), [
    "서울",
    "교통공사",
  ]);
});

// 공개 데이터가 갱신돼도 예전 기업명·검사 기준일을 기대값으로 고정하지 않는다.
test("기존 검사일 이후 새 체결 기업이 추가되어도 새 기준일로 정렬한다", () => {
  const rows = [
    item("old-finisher", "S7", [event("2026-04-01", "S7")]),
    item("previous-latest", "S7", [event("2026-12-02", "S7")]),
    item("new-finisher", "S7", [event("2026-12-24", "S7")]),
  ];
  assert.deepEqual(
    rows
      .sort((a, b) => compareRaceRunners(a, b, "2026-12-28"))
      .map((row) => row.companyId),
    ["new-finisher", "previous-latest", "old-finisher"],
  );
});
