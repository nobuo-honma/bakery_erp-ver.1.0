import test from "node:test";
import assert from "node:assert/strict";
import { addDaysYMD, formatDateYMD, getMonthRange, normalizeDateStr, parseLocalDate } from "@/lib/date-utils";
import { calculateExpiryDate, generateLotNumber } from "@/lib/lot-generator";
import {
  calculateBomRequirement,
  calculateInventoryForecast,
  calculateMaterialVarianceAdjustments,
  computeMaterialDelta,
  displayToPcs,
  pcsToDisplay,
  roundQuantity,
} from "@/lib/bom-calculator";
import { validateProductionCompletionInput, validateRequiredDate } from "@/lib/validation";
import {
  buildWeighingSheet,
  calculateRecommendedOrder,
  calculateYieldMetrics,
  classifyShelfLifeAging,
  formatRemainingShelfLife,
  proposeFefoAllocation,
} from "@/lib/bakery-domain";

test("date-utils: ローカル日付の正規化と加算がUTCずれしない", () => {
  assert.equal(normalizeDateStr("2026-4-5"), "2026-04-05");
  assert.equal(normalizeDateStr("2026-02-30"), "");
  const d = parseLocalDate("2026-12-28");
  assert.equal(formatDateYMD(d), "2026-12-28");
  assert.equal(addDaysYMD("2026-12-28", 5), "2027-01-02");
  const range = getMonthRange(parseLocalDate("2026-02-10"));
  assert.equal(range.startDate, "2026-02-01");
  assert.equal(range.endDate, "2026-02-28");
});

test("lot-generator: 5年6ヶ月賞味期限とLot採番ルール", () => {
  assert.equal(calculateExpiryDate("2026-08-31"), "2032-02-29");
  assert.equal(generateLotNumber("2026-02-13", "SB"), "スB26SB");
  assert.equal(generateLotNumber("2026-02-13", "YC50"), "13B26YC50");
  assert.equal(generateLotNumber("2026-02-13", "MA-01", 3), "26MA03");
});

test("bom-calculator: 個数換算・BOM所要量・在庫推移", () => {
  assert.deepEqual(pcsToDisplay(50, 24), { cs: 2, p: 1 });
  assert.equal(displayToPcs(2, 1, 24), 50);
  assert.equal(roundQuantity(0.1 + 0.2), 0.3);
  assert.equal(calculateBomRequirement(0.25, "production_qty", 100, 10), 25);
  assert.equal(calculateBomRequirement(2, "cs_qty", 100, 10), 20);

  const forecast = calculateInventoryForecast({
    items: [{ id: "flour", current_qty: 100, item_type: "raw_material" }],
    boms: [{ product_id: "p1", item_id: "flour", usage_rate: 0.5, basis_type: "production_qty" }],
    plans: [{ product_id: "p1", production_date: "2026-12-30", production_kg: 80, planned_cs: 10, status: "planned" }],
    arrivals: [{ item_id: "flour", expected_date: "2026-12-29", quantity: 20, status: "pending" }],
    daysCount: 5,
    startDate: "2026-12-28",
  });
  assert.equal(forecast.byItemId.flour["2026-12-29"].endQty, 120);
  assert.equal(forecast.byItemId.flour["2026-12-30"].endQty, 80);
});

test("validation: 日付・製造実績バリデーション", () => {
  assert.equal(validateRequiredDate("2026-12-28", "製造日").ok, true);
  assert.equal(validateRequiredDate("bad-date", "製造日").ok, false);
  assert.equal(
    validateProductionCompletionInput({ actualCs: 0, actualPiece: 2, unitPerCs: 24, productId: "SB" }).ok,
    false,
  );
  const okRes = validateProductionCompletionInput({ actualCs: 5, actualPiece: 1, unitPerCs: 24, productId: "SB" });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.data.totalActualPcs, 122);
    assert.equal(okRes.data.keepQuantityPacks, 10);
  }
});

test("bakery-domain: エイジング区分・FEFO仮引当・発注丸め・計量シート・歩留まり", () => {
  assert.equal(classifyShelfLifeAging("2031-06-01", "2026-12-28"), "4y_plus");
  assert.equal(classifyShelfLifeAging("2030-06-01", "2026-12-28"), "3y_to_4y");
  assert.equal(classifyShelfLifeAging("2028-06-01", "2026-12-28"), "1y_to_3y");
  assert.equal(classifyShelfLifeAging("2027-06-01", "2026-12-28"), "under_1y");
  assert.equal(classifyShelfLifeAging("2026-12-01", "2026-12-28"), "expired");
  assert.match(formatRemainingShelfLife("2026-12-01", "2026-12-28"), /期限超過/);

  const fefo = proposeFefoAllocation({
    baseDate: "2026-12-28",
    requiredCs: 10,
    minRemainingMonths: 24,
    candidates: [
      { lotCode: "SHORT", expiryDate: "2027-05-01", freeCs: 20 },
      { lotCode: "OLDER", expiryDate: "2030-01-01", freeCs: 6 },
      { lotCode: "NEWER", expiryDate: "2031-05-01", freeCs: 10 },
    ],
  });
  assert.equal(fefo.excludedCount, 1);
  assert.equal(fefo.allocatedCs, 10);
  assert.equal(fefo.shortageCs, 0);
  assert.deepEqual(fefo.allocations, [
    { lotCode: "OLDER", expiryDate: "2030-01-01", allocatedCs: 6 },
    { lotCode: "NEWER", expiryDate: "2031-05-01", allocatedCs: 4 },
  ]);

  const order = calculateRecommendedOrder({
    shortageQty: 32,
    shortageDate: "2027-01-10",
    unitSize: 25,
    leadTimeDays: 7,
    baseDate: "2026-12-28",
  });
  assert.equal(order.recommendedPacks, 2);
  assert.equal(order.recommendedQty, 50);
  assert.equal(order.recommendedOrderDate, "2027-01-03");
  assert.equal(order.isUrgent, false);

  const sheet = buildWeighingSheet({
    productionKg: 100,
    plannedCs: 20,
    boms: [
      {
        item_id: "box",
        usage_rate: 1,
        basis_type: "cs_qty",
        item: { name: "段ボール箱", item_type: "material", unit: "枚", unit_size: 10 },
      },
      {
        item_id: "flour",
        usage_rate: 0.5,
        basis_type: "production_qty",
        item: { name: "強力粉", item_type: "raw_material", unit: "kg", unit_size: 25 },
      },
    ],
  });
  assert.equal(sheet[0].itemId, "flour");
  assert.equal(sheet[0].requiredQty, 50);
  assert.equal(sheet[0].estimatedPacks, 2);
  assert.equal(sheet[1].itemId, "box");
  assert.equal(sheet[1].requiredQty, 20);

  assert.deepEqual(calculateYieldMetrics({ plannedPcs: 200, actualPcs: 196 }), {
    yieldPercent: 98,
    variancePcs: -4,
    status: "good",
  });
  assert.equal(calculateYieldMetrics({ plannedPcs: 200, actualPcs: 160 }).status, "low");
});

test("bom-calculator: 製造実績に応じたケース基準資材の差分調整計算", () => {
  const sampleBoms = [
    { item_id: "flour", item_name: "強力粉", item_type: "raw_material", unit: "kg", usage_rate: 0.5, basis_type: "production_qty" },
    { item_id: "carton", item_name: "段ボール箱", item_type: "material", unit: "枚", usage_rate: 1, basis_type: "cs_qty" },
    { item_id: "pouch", item_name: "アルミ袋", item_type: "material", unit: "枚", usage_rate: 12, basis_type: "cs_qty" },
    { item_id: "tape", item_name: "テープ", item_type: "raw_material", unit: "m", usage_rate: 0.5, basis_type: "cs_qty" },
  ];

  // 計画50c/s → 実績48c/s（未使用分を在庫へ戻す = deltaQty < 0）
  const under = calculateMaterialVarianceAdjustments({
    plannedCs: 50,
    actualCs: 48,
    actualPiece: 0,
    unitPerCs: 24,
    boms: sampleBoms,
  });
  assert.equal(under.actualEquivalentCs, 48);
  assert.equal(under.rows.length, 3); // production_qty の強力粉は除外
  assert.deepEqual(under.rows.find((r) => r.itemId === "carton")?.deltaQty, -2);
  assert.deepEqual(under.rows.find((r) => r.itemId === "pouch")?.deltaQty, -24);
  assert.deepEqual(under.rows.find((r) => r.itemId === "tape")?.deltaQty, -1);

  // 計画50c/s → 実績52c/s（追加消費 = deltaQty > 0）
  const over = calculateMaterialVarianceAdjustments({
    plannedCs: 50,
    actualCs: 52,
    actualPiece: 0,
    unitPerCs: 24,
    boms: sampleBoms,
  });
  assert.equal(over.rows.find((r) => r.itemId === "carton")?.deltaQty, 2);
  assert.equal(over.rows.find((r) => r.itemId === "pouch")?.deltaQty, 24);

  // 端数パックあり（24個入り、6パック = 12個 = 0.5c/s）
  const partial = calculateMaterialVarianceAdjustments({
    plannedCs: 10,
    actualCs: 9,
    actualPiece: 6,
    unitPerCs: 24,
    boms: sampleBoms,
  });
  assert.equal(partial.actualEquivalentCs, 9.5);
  assert.equal(partial.rows.find((r) => r.itemId === "carton")?.actualQty, 10); // Math.round(9.5)
  assert.equal(partial.rows.find((r) => r.itemId === "pouch")?.actualQty, 114); // 9.5 * 12
  assert.equal(partial.rows.find((r) => r.itemId === "tape")?.actualQty, 4.75); // 非materialは小数保持

  // 計画と一致 → 差分0
  const exact = calculateMaterialVarianceAdjustments({
    plannedCs: 20,
    actualCs: 20,
    actualPiece: 0,
    unitPerCs: 24,
    boms: sampleBoms,
  });
  assert.equal(exact.rows.every((r) => r.deltaQty === 0), true);

  // 破損等で実績消費を手入力上書きした際の差分
  assert.equal(computeMaterialDelta(50, 50), 0);
  assert.equal(computeMaterialDelta(50, 51), 1);
  assert.equal(computeMaterialDelta(50, 48), -2);
});

