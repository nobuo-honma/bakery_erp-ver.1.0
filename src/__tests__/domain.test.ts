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
import {
  addMonthsYMD,
  buildKeepSampleSchedule,
  buildLotQrPayload,
  calculateMonthlyProductionReport,
  evaluateInspectionStatuses,
  parseLotFromQrText,
} from "@/lib/erp-extensions";
import {
  buildOrderShipmentSheetSummaries,
  buildShipmentSheetQrPayload,
  parseShipmentQrTarget,
} from "@/lib/shipment-sheet";
import {
  buildTotalPickingList,
  evaluateAllocationCompleteness,
  evaluateOrderReadiness,
  isCarriedOverFromPreviousMonth,
} from "@/lib/shipment-workflow";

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

test("erp-extensions: 月加算の月末丸めとQRペイロード生成・抽出", () => {
  assert.equal(addMonthsYMD("2026-08-31", 6), "2027-02-28");
  assert.equal(addMonthsYMD("2024-02-29", 12), "2025-02-28");
  assert.equal(addMonthsYMD("2026-01-15", 66), "2031-07-15");

  const qrUrl = buildLotQrPayload("スB26SB", "https://example.com/");
  assert.equal(qrUrl, "https://example.com/traceability?lot=%E3%82%B9B26SB");
  assert.equal(parseLotFromQrText(qrUrl), "スB26SB");
  assert.equal(parseLotFromQrText("/traceability?lot=13B26YC50&foo=1"), "13B26YC50");
  assert.equal(parseLotFromQrText('{"lotCode":"26MA03"}'), "26MA03");
  assert.equal(parseLotFromQrText("スB26SB / 2031-08-01 / 10個\n備考"), "スB26SB");
  assert.equal(parseLotFromQrText("  PLAIN-LOT-01  "), "PLAIN-LOT-01");
  assert.equal(buildLotQrPayload("  "), "");
});

test("erp-extensions: 月次原価・歩留まり・資材ロス集計", () => {
  const report = calculateMonthlyProductionReport({
    plans: [
      {
        id: "p1",
        product_id: "SB",
        lot_code: "LOT-001",
        production_date: "2026-12-10",
        production_kg: 100,
        planned_cs: 10,
        planned_units: 240,
        actual_cs: 9,
        actual_piece: 6, // 9*24 + 12 = 228個 = 9.5c/s
        status: "completed",
        products: { name: "保存パン", variant_name: "黒糖", unit_per_cs: 24 },
      },
      {
        id: "p2",
        product_id: "SB",
        lot_code: "LOT-002",
        production_date: "2026-12-12",
        production_kg: 50,
        planned_cs: 5,
        status: "planned", // 完了以外は集計対象外
        products: { name: "保存パン", variant_name: "黒糖", unit_per_cs: 24 },
      },
    ],
    boms: [
      { product_id: "SB", item_id: "flour", usage_rate: 0.5, basis_type: "production_qty" },
      { product_id: "SB", item_id: "box", usage_rate: 1, basis_type: "cs_qty" },
      { product_id: "SB", item_id: "seal", usage_rate: 12, basis_type: "cs_qty" },
    ],
    items: [
      { id: "flour", name: "強力粉", item_type: "raw_material", unit: "kg", unit_price: 200 },
      { id: "box", name: "段ボール箱", item_type: "material", unit: "枚", unit_price: 100 },
      { id: "seal", name: "シール", item_type: "material", unit: "枚", unit_price: 0 }, // 単価未設定
    ],
    adjustments: [
      {
        item_id: "box",
        before_qty: 10,
        after_qty: 8, // 2枚追加消費（ロス）= 200円
        reason: "製造実績差分の資材調整 (Lot: LOT-001)",
      },
      {
        item_id: "box",
        before_qty: 8,
        after_qty: 9, // 1枚戻し = 100円
        reason: "製造実績差分の資材調整 (Lot: LOT-001)",
      },
    ],
  });

  assert.equal(report.planCount, 1);
  assert.equal(report.totalPlannedPcs, 240);
  assert.equal(report.totalActualPcs, 228);
  assert.equal(report.totalActualCs, 9.5);
  assert.equal(report.avgYieldPercent, 95);
  assert.equal(report.totalRawMaterialCost, 10000); // 100 * 0.5 * 200
  assert.equal(report.totalPackagingCost, 950); // 9.5 * 1 * 100
  assert.equal(report.totalEstimatedCost, 10950);
  assert.equal(report.totalMaterialLossCost, 200);
  assert.equal(report.totalMaterialReturnCost, 100);
  assert.equal(report.missingPriceItemCount, 1);
  assert.equal(report.byProduct[0].hasMissingUnitPrice, true);
});

test("erp-extensions: キープサンプル定期経時検査スケジュール", () => {
  const result = buildKeepSampleSchedule({
    samples: [
      {
        id: "s1",
        management_no: "KS-001",
        lot_code: "LOT-A",
        production_date: "2025-12-01",
        expiry_date: "2031-06-01",
        saved_quantity: 10,
        used_quantity: 0,
        products: { name: "保存パン", variant_name: "プレーン" },
      },
      {
        id: "s2",
        management_no: "KS-002",
        lot_code: "LOT-USED",
        production_date: "2024-01-01",
        expiry_date: "2029-07-01",
        saved_quantity: 5,
        used_quantity: 5, // 残0なので除外
      },
      {
        id: "s3",
        management_no: "KS-003",
        lot_code: "LOT-DONE",
        production_date: "2025-12-20",
        expiry_date: "2031-06-20",
        saved_quantity: 6,
        used_quantity: 1,
      },
    ],
    sensoryTests: [
      // 製造直後の検査は45日前ウィンドウ外のため1年検査完了と誤判定されないこと
      { lot_code: "LOT-A", test_date: "2025-12-02" },
      // 1年検査の45日ウィンドウ内のため完了扱い
      { lot_code: "LOT-DONE", test_date: "2026-12-01" },
    ],
    baseDate: "2026-12-28",
    dueSoonDays: 30,
  });

  const lotA1y = result.entries.find((e) => e.lotCode === "LOT-A" && e.milestoneMonths === 12);
  assert.equal(lotA1y?.status, "overdue");
  assert.equal(lotA1y?.matchedTestDate, null);

  const lotDone1y = result.entries.find((e) => e.lotCode === "LOT-DONE" && e.milestoneMonths === 12);
  assert.equal(lotDone1y?.status, "completed");
  assert.equal(lotDone1y?.matchedTestDate, "2026-12-01");

  assert.equal(result.entries.some((e) => e.lotCode === "LOT-USED"), false);
  assert.equal(result.overdueCount, 1);
  assert.equal(result.completedCount, 1);
});

test("erp-extensions: 設備校正・点検期限アラート一元判定", () => {
  const res = evaluateInspectionStatuses(
    [
      {
        key: "scale",
        code: "YO-15",
        title: "電子はかり点検",
        href: "/scale-checks",
        cadence: "daily",
        cadenceLabel: "毎日",
        lastCheckDate: "2026-12-28",
        hasNgAlert: true,
        ngDetail: "誤差±0.2g超過あり",
      },
      {
        key: "area",
        code: "YO-21",
        title: "清掃チェック表",
        href: "/area-cleaning-checks",
        cadence: "daily",
        cadenceLabel: "毎日",
        lastCheckDate: "2026-12-28",
      },
      {
        key: "cleaning",
        code: "YO-22",
        title: "清掃・点検チェック表",
        href: "/cleaning-checks",
        cadence: "daily",
        cadenceLabel: "毎日",
        lastCheckDate: "2026-12-27",
      },
      {
        key: "facility",
        code: "YO-26",
        title: "施設設備チェック表",
        href: "/facility-checks",
        cadence: "daily",
        cadenceLabel: "毎日",
        lastCheckDate: "2026-12-20",
      },
      {
        key: "receiving",
        code: "YO-14",
        title: "原材料受入台帳",
        href: "/material-receiving",
        cadence: "as_needed",
        cadenceLabel: "随時",
        lastCheckDate: "2026-12-25",
      },
    ],
    "2026-12-28",
  );

  assert.equal(res.ngAlertCount, 1);
  assert.equal(res.okCount, 1);
  assert.equal(res.missingCount, 1);
  assert.equal(res.overdueCount, 1);
  assert.deepEqual(
    res.items.map((i) => i.level),
    ["ng_alert", "overdue", "missing_today", "ok", "reference"],
  );
});

test("shipment-sheet: 受注QRペイロード生成・解析と複数ロット内訳集計", () => {
  const url = buildShipmentSheetQrPayload({
    origin: "https://example.com",
    basePath: "/BAKERY-ERP",
    customerOrderNo: "PO-2026-001",
    shipDate: "2026-12-30T13:00:00",
  });
  assert.equal(
    url,
    "https://example.com/BAKERY-ERP/shipments/sheet?order=PO-2026-001&date=2026-12-30",
  );
  assert.deepEqual(parseShipmentQrTarget(url), {
    kind: "order",
    customerOrderNo: "PO-2026-001",
    shipDate: "2026-12-30",
  });

  const orderIdUrl = buildShipmentSheetQrPayload({
    origin: "https://example.com",
    orderId: "ord-2026-01-abc-999",
    shipDate: "2026-12-30",
  });
  assert.deepEqual(parseShipmentQrTarget(orderIdUrl), {
    kind: "orderId",
    orderId: "ord-2026-01",
    shipDate: "2026-12-30",
  });

  assert.deepEqual(parseShipmentQrTarget("https://example.com/traceability?lot=%E3%82%A2A26C3"), {
    kind: "lot",
    lotCode: "アA26C3",
  });
  assert.deepEqual(parseShipmentQrTarget('{"orderNo":"PO-999","date":"2026-12-30"}'), {
    kind: "order",
    customerOrderNo: "PO-999",
    shipDate: "2026-12-30",
  });
  assert.deepEqual(parseShipmentQrTarget("アA26C3"), {
    kind: "lot",
    lotCode: "アA26C3",
  });

  // C3 が 80c/s（24個/cs = 1920個）の受注に対し、3ロットで出荷
  const summaries = buildOrderShipmentSheetSummaries([
    {
      id: "s1",
      order_id: "ord-c3",
      ship_date: "2026-12-30T13:00:00",
      lot_code: "アA26C3",
      qty_cs: 25,
      qty_piece: 0,
      status: "shipped",
      orders: {
        product_id: "C3",
        quantity: 80 * 24,
        desired_ship_date: "2026-12-31",
        planned_ship_date: "2026-12-30",
        customer_order_no: "PO-2026-001",
        customers: { name: "〇〇市 防災課" },
        products: { name: "保存パン", variant_name: "チョコ", unit_per_cs: 24 },
      },
    },
    {
      id: "s2",
      order_id: "ord-c3",
      ship_date: "2026-12-30T13:00:00",
      lot_code: "イA26C3",
      qty_cs: 35,
      qty_piece: 0,
      status: "shipped",
      orders: {
        product_id: "C3",
        quantity: 80 * 24,
        desired_ship_date: "2026-12-31",
        planned_ship_date: "2026-12-30",
        customer_order_no: "PO-2026-001",
        customers: { name: "〇〇市 防災課" },
        products: { name: "保存パン", variant_name: "チョコ", unit_per_cs: 24 },
      },
    },
    {
      id: "s3",
      order_id: "ord-c3",
      ship_date: "2026-12-30T13:00:00",
      lot_code: "ウA26C3",
      qty_cs: 20,
      qty_piece: 0,
      status: "shipped",
      orders: {
        product_id: "C3",
        quantity: 80 * 24,
        desired_ship_date: "2026-12-31",
        planned_ship_date: "2026-12-30",
        customer_order_no: "PO-2026-001",
        customers: { name: "〇〇市 防災課" },
        products: { name: "保存パン", variant_name: "チョコ", unit_per_cs: 24 },
      },
    },
  ]);

  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].totalLotEntries, 3);
  const c3 = summaries[0].products[0];
  assert.equal(c3.productId, "C3");
  assert.equal(c3.orderedCs, 80);
  assert.equal(c3.shippedCs, 80);
  assert.equal(c3.variancePcs, 0);
  assert.equal(c3.status, "matched");
  assert.deepEqual(
    c3.lots.map((l) => ({ lot: l.lotCode, cs: l.qtyCs, pct: l.sharePercent })),
    [
      { lot: "アA26C3", cs: 25, pct: 31.3 },
      { lot: "イA26C3", cs: 35, pct: 43.8 },
      { lot: "ウA26C3", cs: 20, pct: 25 },
    ],
  );
});

test("shipment-workflow: 在庫充足判定・前月繰越・分納判定・まとめピッキング集計", () => {
  // #1 在庫充足判定
  assert.equal(
    evaluateOrderReadiness({
      items: [{ id: "o1", product_id: "C3", quantity: 240, status: "received" }],
      stockByProductId: { C3: 240 },
    }).status,
    "ready",
  );
  assert.equal(
    evaluateOrderReadiness({
      items: [{ id: "o1", product_id: "C3", quantity: 240, status: "received" }],
      stockByProductId: { C3: 100 },
    }).status,
    "shortage",
  );
  assert.equal(
    evaluateOrderReadiness({
      items: [{ id: "o1", product_id: "C3", quantity: 240, status: "in_production" }],
      stockByProductId: { C3: 100 },
    }).status,
    "in_production",
  );
  assert.equal(
    evaluateOrderReadiness({
      items: [{ id: "o1", product_id: "C3", quantity: 240, status: "received" }],
      stockByProductId: { C3: 0 },
      hasProductionPlan: true,
    }).status,
    "in_production",
  );

  // #2 前月繰越判定
  assert.equal(isCarriedOverFromPreviousMonth("2026-11-30", "2026-12-05"), true);
  assert.equal(isCarriedOverFromPreviousMonth("2026-12-01", "2026-12-05"), false);
  assert.equal(isCarriedOverFromPreviousMonth("", "2026-12-05"), false);

  // #2 分納（全数一致/一部不足）判定
  const partial = evaluateAllocationCompleteness({
    orders: [
      { id: "o1", product_id: "C3", quantity: 80 * 24, products: { name: "保存パン", unit_per_cs: 24 } },
    ],
    groupedStocks: { C3: [{ id: "st1" }, { id: "st2" }] },
    shipInputs: { st1: { cs: 25, p: "" }, st2: { cs: 35, p: "" } },
  });
  assert.equal(partial.isPartial, true);
  assert.equal(partial.allFulfilled, false);
  assert.equal(partial.totalShortagePcs, 20 * 24);
  assert.equal(partial.shortageLines[0].formattedShortage, "20 c/s");

  const full = evaluateAllocationCompleteness({
    orders: [
      { id: "o1", product_id: "C3", quantity: 80 * 24, products: { name: "保存パン", unit_per_cs: 24 } },
    ],
    groupedStocks: { C3: [{ id: "st1" }, { id: "st2" }] },
    shipInputs: { st1: { cs: 25, p: "" }, st2: { cs: 55, p: "" } },
  });
  assert.equal(full.allFulfilled, true);
  assert.equal(full.isPartial, false);

  // #5 まとめピッキング表（同日合算 + FEFO推奨Lot）
  const picking = buildTotalPickingList({
    targetDate: "2026-12-30",
    orderGroups: [
      {
        groupId: "g1",
        customerOrderNo: "PO-1",
        customerName: "A市",
        plannedShipDate: "2026-12-30",
        items: [{ id: "o1", product_id: "C3", quantity: 30 * 24, products: { name: "保存パン", variant_name: "チョコ", unit_per_cs: 24 } }],
      },
      {
        groupId: "g2",
        customerOrderNo: "PO-2",
        customerName: "B市",
        plannedShipDate: "2026-12-30",
        items: [{ id: "o2", product_id: "C3", quantity: 50 * 24, products: { name: "保存パン", variant_name: "チョコ", unit_per_cs: 24 } }],
      },
      {
        groupId: "g3",
        customerOrderNo: "PO-3",
        customerName: "C市（別日）",
        plannedShipDate: "2027-01-05",
        items: [{ id: "o3", product_id: "C3", quantity: 10 * 24, products: { name: "保存パン", variant_name: "チョコ", unit_per_cs: 24 } }],
      },
    ],
    stocksByProductId: {
      C3: [
        { id: "st2", product_id: "C3", lot_code: "イA26C3", expiry_date: "2031-07-01", total_pieces: 60 * 24 },
        { id: "st1", product_id: "C3", lot_code: "アA26C3", expiry_date: "2031-06-01", total_pieces: 25 * 24 },
      ],
    },
  });

  assert.equal(picking.orderCount, 2);
  assert.equal(picking.totalCs, 80);
  assert.equal(picking.totalShortageProducts, 0);
  assert.deepEqual(
    picking.rows[0].recommendedLots.map((l) => ({ lot: l.lotCode, cs: l.recommendedCs })),
    [
      { lot: "アA26C3", cs: 25 },
      { lot: "イA26C3", cs: 55 },
    ],
  );
  assert.equal(picking.rows[0].customers.length, 2);
});
