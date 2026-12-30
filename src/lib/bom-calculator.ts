import { addDaysYMD, getTodayString, normalizeDateStr } from "@/lib/date-utils";

/**
 * 浮動小数点演算の丸め誤差を抑えるため、小数第4位で丸める。
 */
export function roundQuantity(value: number, decimals: number = 4): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function nonNegativeNumber(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return num;
}

/**
 * 個数を「ケース(c/s) + パック(p)」へ変換する（1パック = 2個）。
 */
export function pcsToDisplay(totalPcs: number, unitPerCs: number): { cs: number; p: number } {
  const safeUnit = unitPerCs > 0 ? unitPerCs : 24;
  const safePcs = Math.max(0, Math.floor(Number.isFinite(totalPcs) ? totalPcs : 0));
  const cs = Math.floor(safePcs / safeUnit);
  const remainder = safePcs % safeUnit;
  const p = Math.floor(remainder / 2);
  return { cs, p };
}

/**
 * 「ケース(c/s) + パック(p)」を総個数へ変換する（1パック = 2個）。
 */
export function displayToPcs(cs: number, p: number, unitPerCs: number): number {
  const safeUnit = unitPerCs > 0 ? unitPerCs : 24;
  const safeCs = nonNegativeNumber(cs);
  const safeP = nonNegativeNumber(p);
  return Math.round(safeCs * safeUnit + safeP * 2);
}

export function formatCsAndP(cs: number, p: number): string {
  return [cs > 0 ? `${cs} c/s` : "", p > 0 ? `${p} p` : ""].filter(Boolean).join(" ") || "0";
}

export type BomRule = {
  product_id: string;
  item_id: string;
  usage_rate: number;
  basis_type: string;
};

export function calculateBomRequirement(
  usageRate: number,
  basisType: string,
  productionKg: number,
  plannedCs: number,
): number {
  const safeRate = nonNegativeNumber(usageRate);
  const baseQty =
    basisType === "production_qty"
      ? nonNegativeNumber(productionKg)
      : nonNegativeNumber(plannedCs);
  return roundQuantity(safeRate * baseQty);
}

export function aggregateBomRequirements(
  boms: BomRule[],
  plans: Array<{ product_id: string; production_kg: number; planned_cs: number }>,
): Map<string, number> {
  const bomsByProduct = new Map<string, BomRule[]>();
  for (const bom of boms) {
    const list = bomsByProduct.get(bom.product_id) ?? [];
    list.push(bom);
    bomsByProduct.set(bom.product_id, list);
  }

  const totals = new Map<string, number>();
  for (const plan of plans) {
    for (const bom of bomsByProduct.get(plan.product_id) ?? []) {
      const req = calculateBomRequirement(
        bom.usage_rate,
        bom.basis_type,
        plan.production_kg,
        plan.planned_cs,
      );
      if (req <= 0) continue;
      totals.set(bom.item_id, roundQuantity((totals.get(bom.item_id) ?? 0) + req));
    }
  }
  return totals;
}

export type ForecastDayEntry = {
  date: string;
  inQty: number;
  arrivedQty: number;
  outQty: number;
  endQty: number;
};

export type ForecastInputItem = {
  id: string;
  current_qty: number;
  item_type?: "raw_material" | "material";
};

export type ForecastInputArrival = {
  item_id: string;
  expected_date: string;
  quantity: number;
  status?: string;
};

export type ForecastInputPlan = {
  product_id: string;
  production_date: string;
  production_kg: number;
  planned_cs: number;
  status?: string;
};

/**
 * 指定日数分の原材料・資材 在庫推移シミュレーションを作成する。
 */
export function calculateInventoryForecast(params: {
  items: ForecastInputItem[];
  boms: BomRule[];
  plans: ForecastInputPlan[];
  arrivals: ForecastInputArrival[];
  daysCount?: number;
  startDate?: string;
}): {
  dates: string[];
  byItemId: Record<string, Record<string, ForecastDayEntry>>;
} {
  const daysCount = params.daysCount ?? 20;
  const startDate = normalizeDateStr(params.startDate) || getTodayString();
  const dates = Array.from({ length: daysCount }, (_, i) => addDaysYMD(startDate, i));
  const dateSet = new Set(dates);
  const isRawMaterialById = new Map(
    params.items.map((item) => [item.id, item.item_type !== "material"]),
  );

  const bomsByProduct = new Map<string, BomRule[]>();
  for (const bom of params.boms) {
    const list = bomsByProduct.get(bom.product_id) ?? [];
    list.push(bom);
    bomsByProduct.set(bom.product_id, list);
  }

  const byItemId: Record<string, Record<string, ForecastDayEntry>> = {};
  for (const item of params.items) {
    const dayMap: Record<string, ForecastDayEntry> = {};
    for (const d of dates) {
      dayMap[d] = { date: d, inQty: 0, arrivedQty: 0, outQty: 0, endQty: 0 };
    }
    byItemId[item.id] = dayMap;
  }

  for (const arr of params.arrivals) {
    const arrivalDate = normalizeDateStr(arr.expected_date);
    if (!arrivalDate) continue;
    const dStr = arr.status === "arrived"
      ? arrivalDate
      : arrivalDate < startDate
        ? startDate
        : arrivalDate;
    if (!dateSet.has(dStr) || !byItemId[arr.item_id]) continue;
    if (arr.status === "arrived" && arrivalDate < startDate) continue;
    const rawMaterial = isRawMaterialById.get(arr.item_id) ?? true;
    const qty = rawMaterial
      ? roundQuantity(nonNegativeNumber(arr.quantity))
      : Math.round(nonNegativeNumber(arr.quantity));
    if (arr.status === "arrived") {
      byItemId[arr.item_id][dStr].arrivedQty = roundQuantity(
        byItemId[arr.item_id][dStr].arrivedQty + qty,
      );
    } else {
      byItemId[arr.item_id][dStr].inQty = roundQuantity(
        byItemId[arr.item_id][dStr].inQty + qty,
      );
    }
  }

  for (const plan of params.plans) {
    if (plan.status && plan.status !== "planned") continue;
    const planDate = normalizeDateStr(plan.production_date);
    if (!planDate) continue;
    const dStr = planDate < startDate ? startDate : planDate;
    if (!dateSet.has(dStr)) continue;

    for (const bom of bomsByProduct.get(plan.product_id) ?? []) {
      if (!byItemId[bom.item_id]) continue;
      const req = calculateBomRequirement(
        bom.usage_rate,
        bom.basis_type,
        plan.production_kg,
        plan.planned_cs,
      );
      const outQty = isRawMaterialById.get(bom.item_id) === false
        ? Math.round(req)
        : req;
      byItemId[bom.item_id][dStr].outQty = roundQuantity(
        byItemId[bom.item_id][dStr].outQty + outQty,
      );
    }
  }

  for (const item of params.items) {
    let running = Number.isFinite(item.current_qty) ? item.current_qty : 0;
    for (const d of dates) {
      const entry = byItemId[item.id][d];
      const rawNext = roundQuantity(running + entry.inQty - entry.outQty);
      running = item.item_type === "material" ? Math.round(rawNext) : rawNext;
      entry.endQty = running;
    }
  }

  return { dates, byItemId };
}

export type MaterialVarianceBomItem = {
  item_id: string;
  usage_rate: number;
  basis_type: string;
  item_name?: string;
  item_type?: "raw_material" | "material" | string;
  unit?: string;
};

export type MaterialVarianceRow = {
  itemId: string;
  itemName: string;
  itemType: "raw_material" | "material";
  unit: string;
  usageRate: number;
  basisType: string;
  plannedQty: number;
  actualQty: number;
  /** actualQty - plannedQty（正: 追加消費のため在庫から減算、負: 未使用分のため在庫へ戻し） */
  deltaQty: number;
};

/**
 * 実績消費量と計画消費量の差分（delta = 実績 - 計画）を丸め誤差なく算出する。
 * 正の値は追加消費（在庫減算）、負の値は余剰戻し（在庫加算）を表す。
 */
export function computeMaterialDelta(plannedQty: number, actualQty: number): number {
  return roundQuantity(nonNegativeNumber(actualQty) - nonNegativeNumber(plannedQty), 4);
}

/**
 * 製造計画ケース数と実績完成数から、ケース基準BOM（包装資材・段ボール等）の差分調整一覧を算出する。
 * 原材料（basis_type === "production_qty"）は仕込時に確定消費されるため対象外とする。
 */
export function calculateMaterialVarianceAdjustments(params: {
  plannedCs: number;
  actualCs: number;
  actualPiece: number;
  unitPerCs: number;
  boms: MaterialVarianceBomItem[];
}): {
  plannedCs: number;
  actualEquivalentCs: number;
  rows: MaterialVarianceRow[];
} {
  const safeUnitPerCs = params.unitPerCs > 0 ? params.unitPerCs : 24;
  const safePlannedCs = nonNegativeNumber(params.plannedCs);
  const actualTotalPcs = displayToPcs(params.actualCs, params.actualPiece, safeUnitPerCs);
  const actualEquivalentCs = roundQuantity(actualTotalPcs / safeUnitPerCs, 4);

  const rows: MaterialVarianceRow[] = [];
  for (const bom of params.boms) {
    if (bom.basis_type === "production_qty") continue;
    const usageRate = nonNegativeNumber(bom.usage_rate);
    if (usageRate <= 0) continue;

    // 製造開始時（start_production_plan）の引き落とし量と一致させる
    const plannedQty = calculateBomRequirement(usageRate, bom.basis_type, 0, safePlannedCs);
    const rawActualQty = roundQuantity(usageRate * actualEquivalentCs, 4);
    const isMaterial = bom.item_type === "material";
    const actualQty = isMaterial ? Math.round(rawActualQty) : rawActualQty;
    const deltaQty = computeMaterialDelta(plannedQty, actualQty);

    rows.push({
      itemId: bom.item_id,
      itemName: bom.item_name || bom.item_id,
      itemType: isMaterial ? "material" : "raw_material",
      unit: bom.unit || "",
      usageRate,
      basisType: bom.basis_type,
      plannedQty,
      actualQty,
      deltaQty,
    });
  }

  return {
    plannedCs: safePlannedCs,
    actualEquivalentCs,
    rows,
  };
}

