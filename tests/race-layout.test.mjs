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
test("실제 체결 기업은 포스코가 왼쪽, LG전자가 가장 오른쪽이며 사명은 보존한다", async () => {
  const data = JSON.parse(
    await readFile(
      new URL("../data/current-2026-fact-seed.json", import.meta.url),
    ),
  );
  const rows = data.records
    .filter((r) => r.stage === "S7")
    .sort((a, b) => compareRaceRunners(a, b, asOf));
  assert.equal(rows[0].companyId, "posco");
  assert.equal(rows.at(-1).companyId, "lg-electronics");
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
