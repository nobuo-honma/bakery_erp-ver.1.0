import {
  addDaysYMD,
  formatDateYMD,
  getTodayString,
  normalizeDateStr,
  parseLocalDate,
} from "@/lib/date-utils";
import {
  calculateBomRequirement,
  displayToPcs,
  nonNegativeNumber,
  roundQuantity,
} from "@/lib/bom-calculator";

/**
 * ローカル日付（JST基準）に月数を加算し、月末超過時はその月の末日に丸める。
 */
export function addMonthsYMD(dateStr: string, months: number): string {
  const base = parseLocalDate(dateStr);
  if (Number.isNaN(base.getTime())) return "";
  const originalDay = base.getDate();
  const targetYear = base.getFullYear();
  const targetMonthIndex = base.getMonth() + months;
  const firstOfTarget = new Date(targetYear, targetMonthIndex, 1);
  const lastDayOfTarget = new Date(
    firstOfTarget.getFullYear(),
    firstOfTarget.getMonth() + 1,
    0,
  ).getDate();
  const clampedDay = Math.min(originalDay, lastDayOfTarget);
  return formatDateYMD(
    new Date(firstOfTarget.getFullYear(), firstOfTarget.getMonth(), clampedDay),
  );
}

/**
 * 2つのローカル日付文字列の差（target - base）を日数で返す。
 */
export function diffDaysYMD(targetDateStr: string, baseDateStr: string): number | null {
  const t = parseLocalDate(targetDateStr);
  const b = parseLocalDate(baseDateStr);
  if (Number.isNaN(t.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((t.getTime() - b.getTime()) / (24 * 60 * 60 * 1000));
}

// ============================================================
// #7 / #8 QRコード生成・読取ペイロード処理
// ============================================================

/**
 * 現品票・ケース札・パレット札用 QRコードの内容を生成する。
 * スマホ標準カメラで読み取るとトレーサビリティページが開く URL 形式を優先する。
 */
export function buildLotQrPayload(lotCode: string, origin?: string): string {
  const cleanLot = lotCode.trim();
  if (!cleanLot) return "";
  const encoded = encodeURIComponent(cleanLot);
  if (origin && origin.startsWith("http")) {
    return `${origin.replace(/\/+$/, "")}/traceability?lot=${encoded}`;
  }
  return cleanLot;
}

/**
 * QRコード・バーコード・手入力文字列から Lot番号を抽出する。
 * 対応形式:
 * 1. URL (?lot=...)
 * 2. JSON ({"lot": "..."} / {"lotCode": "..."} / {"lot_code": "..."})
 * 3. キープサンプル複数行ラベル ("Lot / 期限 / 個数")
 * 4. プレーンLot文字列
 */
export function parseLotFromQrText(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const url = new URL(trimmed);
      const lotParam = url.searchParams.get("lot")?.trim();
      if (lotParam) return lotParam;
    } catch {
      // URLパース失敗時は後続ルールへ
    }
  }

  if (trimmed.includes("?lot=")) {
    const match = trimmed.match(/[?&]lot=([^&\s#]+)/);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]).trim();
      } catch {
        return match[1].trim();
      }
    }
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const lot = parsed.lot ?? parsed.lotCode ?? parsed.lot_code;
      if (typeof lot === "string" && lot.trim()) return lot.trim();
    } catch {
      // JSONパース失敗時は後続ルールへ
    }
  }

  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? "";
  if (firstLine.includes(" / ")) {
    const firstPart = firstLine.split(" / ")[0]?.trim();
    if (firstPart) return firstPart;
  }

  return firstLine;
}

// ============================================================
// #9 月次 原価・歩留まり・資材ロス分析
// ============================================================

export type ReportPlanRow = {
  id: string;
  product_id: string;
  lot_code: string;
  production_date: string;
  production_kg: number;
  planned_cs: number;
  planned_units?: number | null;
  actual_cs?: number | null;
  actual_piece?: number | null;
  status: string;
  products?: {
    name?: string | null;
    variant_name?: string | null;
    unit_per_cs?: number | null;
  } | null;
};

export type ReportBomRow = {
  product_id: string;
  item_id: string;
  usage_rate: number;
  basis_type: string;
};

export type ReportItemRow = {
  id: string;
  name: string;
  item_type?: string | null;
  unit?: string | null;
  unit_price?: number | null;
};

export type ReportAdjustmentRow = {
  item_id?: string | null;
  before_qty?: number | null;
  after_qty?: number | null;
  reason?: string | null;
  created_at?: string | null;
};

export type MonthlyProductCostRow = {
  productId: string;
  productName: string;
  variantName: string;
  planCount: number;
  plannedPcs: number;
  actualPcs: number;
  actualEquivalentCs: number;
  yieldPercent: number;
  rawMaterialCost: number;
  packagingCost: number;
  totalEstimatedCost: number;
  rawCostPerCs: number;
  packagingCostPerCs: number;
  totalCostPerCs: number;
  materialLossCost: number;
  hasMissingUnitPrice: boolean;
};

export type MonthlyLotReportRow = {
  planId: string;
  productionDate: string;
  lotCode: string;
  productId: string;
  productName: string;
  plannedPcs: number;
  actualPcs: number;
  actualEquivalentCs: number;
  yieldPercent: number;
  estimatedCost: number;
  costPerCs: number;
  materialLossCost: number;
  materialReturnCost: number;
};

export type MonthlyProductionReport = {
  planCount: number;
  totalPlannedPcs: number;
  totalActualPcs: number;
  totalActualCs: number;
  avgYieldPercent: number;
  totalRawMaterialCost: number;
  totalPackagingCost: number;
  totalEstimatedCost: number;
  totalMaterialLossCost: number;
  totalMaterialReturnCost: number;
  missingPriceItemCount: number;
  byProduct: MonthlyProductCostRow[];
  byLot: MonthlyLotReportRow[];
};

export function calculateMonthlyProductionReport(params: {
  plans: ReportPlanRow[];
  boms: ReportBomRow[];
  items: ReportItemRow[];
  adjustments: ReportAdjustmentRow[];
}): MonthlyProductionReport {
  const itemById = new Map(params.items.map((item) => [item.id, item]));
  const bomsByProduct = new Map<string, ReportBomRow[]>();
  for (const bom of params.boms) {
    const list = bomsByProduct.get(bom.product_id) ?? [];
    list.push(bom);
    bomsByProduct.set(bom.product_id, list);
  }

  // Lotごとの資材実績差分調整（製造実績差分の資材調整）を集計
  const lossByLot = new Map<string, number>();
  const returnByLot = new Map<string, number>();
  const missingPriceIds = new Set<string>();

  for (const adj of params.adjustments) {
    if (!adj.item_id || !adj.reason || !adj.reason.includes("製造実績差分の資材調整")) continue;
    const lotMatch = adj.reason.match(/Lot:\s*([^,)]+)/);
    const lotCode = lotMatch?.[1]?.trim();
    if (!lotCode) continue;

    const item = itemById.get(adj.item_id);
    const unitPrice = nonNegativeNumber(item?.unit_price);
    const beforeQty = Number(adj.before_qty) || 0;
    const afterQty = Number(adj.after_qty) || 0;
    // 在庫が減った（before > after）= 追加消費・破損ロス / 増えた = 未使用分の戻し
    const diff = beforeQty - afterQty;
    const costImpact = roundQuantity(Math.abs(diff) * unitPrice, 2);
    if (diff > 0) {
      lossByLot.set(lotCode, roundQuantity((lossByLot.get(lotCode) ?? 0) + costImpact, 2));
    } else if (diff < 0) {
      returnByLot.set(lotCode, roundQuantity((returnByLot.get(lotCode) ?? 0) + costImpact, 2));
    }
  }

  const completedPlans = params.plans.filter((p) => p.status === "completed");
  const productAgg = new Map<
    string,
    {
      productId: string;
      productName: string;
      variantName: string;
      planCount: number;
      plannedPcs: number;
      actualPcs: number;
      actualEquivalentCs: number;
      rawMaterialCost: number;
      packagingCost: number;
      materialLossCost: number;
      hasMissingUnitPrice: boolean;
    }
  >();

  const byLot: MonthlyLotReportRow[] = [];
  let totalPlannedPcs = 0;
  let totalActualPcs = 0;
  let totalActualCs = 0;
  let totalRawMaterialCost = 0;
  let totalPackagingCost = 0;
  let totalMaterialLossCost = 0;
  let totalMaterialReturnCost = 0;

  for (const plan of completedPlans) {
    const unitPerCs = plan.products?.unit_per_cs && plan.products.unit_per_cs > 0
      ? plan.products.unit_per_cs
      : 24;
    const plannedPcs = plan.planned_units && plan.planned_units > 0
      ? plan.planned_units
      : Math.round(nonNegativeNumber(plan.planned_cs) * unitPerCs);
    const actualCs = nonNegativeNumber(plan.actual_cs ?? plan.planned_cs);
    const actualPiece = nonNegativeNumber(plan.actual_piece ?? 0);
    const actualPcs = displayToPcs(actualCs, actualPiece, unitPerCs);
    const actualEquivalentCs = roundQuantity(actualPcs / unitPerCs, 4);
    const yieldPercent = plannedPcs > 0 ? roundQuantity((actualPcs / plannedPcs) * 100, 1) : 0;

    let rawCost = 0;
    let packCost = 0;
    let planMissingPrice = false;

    for (const bom of bomsByProduct.get(plan.product_id) ?? []) {
      const item = itemById.get(bom.item_id);
      const unitPrice = nonNegativeNumber(item?.unit_price);
      if (unitPrice <= 0) {
        planMissingPrice = true;
        missingPriceIds.add(bom.item_id);
      }
      const qty = calculateBomRequirement(
        bom.usage_rate,
        bom.basis_type,
        plan.production_kg,
        actualEquivalentCs,
      );
      const lineCost = roundQuantity(qty * unitPrice, 2);
      if (bom.basis_type === "production_qty" || item?.item_type === "raw_material") {
        if (bom.basis_type === "production_qty") {
          rawCost = roundQuantity(rawCost + lineCost, 2);
        } else {
          packCost = roundQuantity(packCost + lineCost, 2);
        }
      } else {
        packCost = roundQuantity(packCost + lineCost, 2);
      }
    }

    const estimatedCost = roundQuantity(rawCost + packCost, 2);
    const costPerCs = actualEquivalentCs > 0 ? Math.round(estimatedCost / actualEquivalentCs) : 0;
    const lossCost = lossByLot.get(plan.lot_code) ?? 0;
    const returnCost = returnByLot.get(plan.lot_code) ?? 0;

    totalPlannedPcs += plannedPcs;
    totalActualPcs += actualPcs;
    totalActualCs = roundQuantity(totalActualCs + actualEquivalentCs, 2);
    totalRawMaterialCost = roundQuantity(totalRawMaterialCost + rawCost, 2);
    totalPackagingCost = roundQuantity(totalPackagingCost + packCost, 2);
    totalMaterialLossCost = roundQuantity(totalMaterialLossCost + lossCost, 2);
    totalMaterialReturnCost = roundQuantity(totalMaterialReturnCost + returnCost, 2);

    const pName = plan.products?.name || plan.product_id;
    const vName = plan.products?.variant_name || "";
    const existing = productAgg.get(plan.product_id) ?? {
      productId: plan.product_id,
      productName: pName,
      variantName: vName,
      planCount: 0,
      plannedPcs: 0,
      actualPcs: 0,
      actualEquivalentCs: 0,
      rawMaterialCost: 0,
      packagingCost: 0,
      materialLossCost: 0,
      hasMissingUnitPrice: false,
    };
    existing.planCount += 1;
    existing.plannedPcs += plannedPcs;
    existing.actualPcs += actualPcs;
    existing.actualEquivalentCs = roundQuantity(existing.actualEquivalentCs + actualEquivalentCs, 4);
    existing.rawMaterialCost = roundQuantity(existing.rawMaterialCost + rawCost, 2);
    existing.packagingCost = roundQuantity(existing.packagingCost + packCost, 2);
    existing.materialLossCost = roundQuantity(existing.materialLossCost + lossCost, 2);
    existing.hasMissingUnitPrice = existing.hasMissingUnitPrice || planMissingPrice;
    productAgg.set(plan.product_id, existing);

    byLot.push({
      planId: plan.id,
      productionDate: plan.production_date,
      lotCode: plan.lot_code,
      productId: plan.product_id,
      productName: vName ? `${pName} (${vName})` : pName,
      plannedPcs,
      actualPcs,
      actualEquivalentCs,
      yieldPercent,
      estimatedCost: Math.round(estimatedCost),
      costPerCs,
      materialLossCost: Math.round(lossCost),
      materialReturnCost: Math.round(returnCost),
    });
  }

  const byProduct: MonthlyProductCostRow[] = Array.from(productAgg.values())
    .map((row) => {
      const totalEstimatedCost = roundQuantity(row.rawMaterialCost + row.packagingCost, 2);
      const cs = row.actualEquivalentCs;
      return {
        productId: row.productId,
        productName: row.productName,
        variantName: row.variantName,
        planCount: row.planCount,
        plannedPcs: row.plannedPcs,
        actualPcs: row.actualPcs,
        actualEquivalentCs: roundQuantity(cs, 2),
        yieldPercent:
          row.plannedPcs > 0 ? roundQuantity((row.actualPcs / row.plannedPcs) * 100, 1) : 0,
        rawMaterialCost: Math.round(row.rawMaterialCost),
        packagingCost: Math.round(row.packagingCost),
        totalEstimatedCost: Math.round(totalEstimatedCost),
        rawCostPerCs: cs > 0 ? Math.round(row.rawMaterialCost / cs) : 0,
        packagingCostPerCs: cs > 0 ? Math.round(row.packagingCost / cs) : 0,
        totalCostPerCs: cs > 0 ? Math.round(totalEstimatedCost / cs) : 0,
        materialLossCost: Math.round(row.materialLossCost),
        hasMissingUnitPrice: row.hasMissingUnitPrice,
      };
    })
    .sort((a, b) => b.totalEstimatedCost - a.totalEstimatedCost);

  byLot.sort((a, b) => b.productionDate.localeCompare(a.productionDate));

  return {
    planCount: completedPlans.length,
    totalPlannedPcs,
    totalActualPcs,
    totalActualCs,
    avgYieldPercent:
      totalPlannedPcs > 0 ? roundQuantity((totalActualPcs / totalPlannedPcs) * 100, 1) : 0,
    totalRawMaterialCost: Math.round(totalRawMaterialCost),
    totalPackagingCost: Math.round(totalPackagingCost),
    totalEstimatedCost: Math.round(totalRawMaterialCost + totalPackagingCost),
    totalMaterialLossCost: Math.round(totalMaterialLossCost),
    totalMaterialReturnCost: Math.round(totalMaterialReturnCost),
    missingPriceItemCount: missingPriceIds.size,
    byProduct,
    byLot,
  };
}

// ============================================================
// #10 キープサンプル 定期経時検査スケジュール（5年6ヶ月保存）
// ============================================================

export const KEEP_SAMPLE_MILESTONES = [
  { months: 12, label: "1年検査" },
  { months: 24, label: "2年検査" },
  { months: 36, label: "3年検査" },
  { months: 48, label: "4年検査" },
  { months: 60, label: "5年検査" },
  { months: 66, label: "5年6ヶ月（期限満了）" },
] as const;

export type SampleScheduleStatus = "completed" | "overdue" | "due_soon" | "upcoming";

export type SampleScheduleEntry = {
  key: string;
  sampleId: string;
  managementNo: string;
  lotCode: string;
  productName: string;
  productionDate: string;
  expiryDate: string;
  remainingQty: number;
  milestoneMonths: number;
  milestoneLabel: string;
  targetDate: string;
  daysUntil: number;
  status: SampleScheduleStatus;
  matchedTestDate: string | null;
};

export function buildKeepSampleSchedule(params: {
  samples: Array<{
    id: string;
    management_no: string;
    lot_code: string;
    production_date: string;
    expiry_date: string;
    saved_quantity: number;
    used_quantity: number;
    products?: { name?: string | null; variant_name?: string | null } | null;
  }>;
  sensoryTests: Array<{ lot_code: string; test_date: string }>;
  baseDate?: string;
  dueSoonDays?: number;
}): {
  overdueCount: number;
  dueSoonCount: number;
  completedCount: number;
  upcomingCount: number;
  entries: SampleScheduleEntry[];
} {
  const baseDate = normalizeDateStr(params.baseDate) || getTodayString();
  const dueSoonDays = params.dueSoonDays ?? 30;

  const testsByLot = new Map<string, string[]>();
  for (const t of params.sensoryTests) {
    const lot = t.lot_code?.trim();
    const date = normalizeDateStr(t.test_date);
    if (!lot || !date) continue;
    const list = testsByLot.get(lot) ?? [];
    list.push(date);
    testsByLot.set(lot, list);
  }

  const entries: SampleScheduleEntry[] = [];
  let overdueCount = 0;
  let dueSoonCount = 0;
  let completedCount = 0;
  let upcomingCount = 0;

  for (const sample of params.samples) {
    const remain = (Number(sample.saved_quantity) || 0) - (Number(sample.used_quantity) || 0);
    if (remain <= 0) continue;
    const prodDate = normalizeDateStr(sample.production_date);
    if (!prodDate) continue;

    const pName = sample.products?.name || "";
    const vName = sample.products?.variant_name || "";
    const displayProduct = vName ? `${pName} (${vName})` : pName || sample.lot_code;
    const lotTests = (testsByLot.get(sample.lot_code.trim()) ?? []).sort();

    for (const milestone of KEEP_SAMPLE_MILESTONES) {
      const targetDate = addMonthsYMD(prodDate, milestone.months);
      if (!targetDate) continue;
      const daysUntil = diffDaysYMD(targetDate, baseDate);
      if (daysUntil === null) continue;

      // 製造直後の初回官能検査が1年検査として誤判定されないよう、予定日の45日前以降を実施対象とする
      const windowStart = addDaysYMD(targetDate, -45);
      const matchedTestDate = lotTests.find((d) => d >= windowStart) ?? null;

      let status: SampleScheduleStatus;
      if (matchedTestDate) {
        status = "completed";
        completedCount += 1;
      } else if (daysUntil < 0) {
        status = "overdue";
        overdueCount += 1;
      } else if (daysUntil <= dueSoonDays) {
        status = "due_soon";
        dueSoonCount += 1;
      } else {
        status = "upcoming";
        upcomingCount += 1;
      }

      entries.push({
        key: `${sample.id}_${milestone.months}`,
        sampleId: sample.id,
        managementNo: sample.management_no,
        lotCode: sample.lot_code,
        productName: displayProduct,
        productionDate: prodDate,
        expiryDate: normalizeDateStr(sample.expiry_date) || sample.expiry_date,
        remainingQty: remain,
        milestoneMonths: milestone.months,
        milestoneLabel: milestone.label,
        targetDate,
        daysUntil,
        status,
        matchedTestDate,
      });
    }
  }

  const orderRank: Record<SampleScheduleStatus, number> = {
    overdue: 0,
    due_soon: 1,
    upcoming: 2,
    completed: 3,
  };
  entries.sort((a, b) => {
    const rankDiff = orderRank[a.status] - orderRank[b.status];
    if (rankDiff !== 0) return rankDiff;
    return a.targetDate.localeCompare(b.targetDate);
  });

  return { overdueCount, dueSoonCount, completedCount, upcomingCount, entries };
}

// ============================================================
// #11 設備校正・点検期限アラート一元判定
// ============================================================

export type InspectionAlertLevel = "ok" | "missing_today" | "overdue" | "ng_alert" | "reference";

export type InspectionCheckInput = {
  key: string;
  code: string;
  title: string;
  href: string;
  cadence: "daily" | "as_needed";
  cadenceLabel: string;
  lastCheckDate: string | null;
  hasNgAlert?: boolean;
  ngDetail?: string;
};

export type InspectionStatusItem = InspectionCheckInput & {
  level: InspectionAlertLevel;
  daysSinceLast: number | null;
  statusLabel: string;
};

export function evaluateInspectionStatuses(
  checks: InspectionCheckInput[],
  baseDate: string = getTodayString(),
): {
  okCount: number;
  missingCount: number;
  overdueCount: number;
  ngAlertCount: number;
  items: InspectionStatusItem[];
} {
  let okCount = 0;
  let missingCount = 0;
  let overdueCount = 0;
  let ngAlertCount = 0;

  const items: InspectionStatusItem[] = checks.map((check) => {
    const lastNorm = normalizeDateStr(check.lastCheckDate);
    const daysSinceLast = lastNorm ? diffDaysYMD(baseDate, lastNorm) : null;

    if (check.hasNgAlert) {
      ngAlertCount += 1;
      return {
        ...check,
        lastCheckDate: lastNorm || null,
        daysSinceLast,
        level: "ng_alert",
        statusLabel: check.ngDetail || "異常判定あり",
      };
    }

    if (check.cadence === "as_needed") {
      return {
        ...check,
        lastCheckDate: lastNorm || null,
        daysSinceLast,
        level: "reference",
        statusLabel: lastNorm ? `最終記録: ${lastNorm}` : "記録なし",
      };
    }

    if (daysSinceLast === 0) {
      okCount += 1;
      return {
        ...check,
        lastCheckDate: lastNorm,
        daysSinceLast,
        level: "ok",
        statusLabel: "本日実施済",
      };
    }

    if (daysSinceLast === 1) {
      missingCount += 1;
      return {
        ...check,
        lastCheckDate: lastNorm,
        daysSinceLast,
        level: "missing_today",
        statusLabel: "本日未実施",
      };
    }

    overdueCount += 1;
    return {
      ...check,
      lastCheckDate: lastNorm || null,
      daysSinceLast,
      level: "overdue",
      statusLabel:
        daysSinceLast === null ? "未記録（要確認）" : `${daysSinceLast}日間未実施`,
    };
  });

  const levelRank: Record<InspectionAlertLevel, number> = {
    ng_alert: 0,
    overdue: 1,
    missing_today: 2,
    ok: 3,
    reference: 4,
  };
  items.sort((a, b) => levelRank[a.level] - levelRank[b.level]);

  return { okCount, missingCount, overdueCount, ngAlertCount, items };
}
