import { addDaysYMD, getTodayString, parseLocalDate } from "@/lib/date-utils";
import { roundQuantity } from "@/lib/bom-calculator";

export type ShelfLifeAgingBucket =
  | "4y_plus"
  | "3y_to_4y"
  | "1y_to_3y"
  | "under_1y"
  | "expired";

export const AGING_META: Record<
  ShelfLifeAgingBucket,
  { label: string; badgeClass: string; cardClass: string; description: string }
> = {
  "4y_plus": {
    label: "4年以上",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
    cardClass: "border-emerald-200 bg-emerald-50 text-emerald-900",
    description: "備蓄標準の長期残存ロット",
  },
  "3y_to_4y": {
    label: "3〜4年",
    badgeClass: "bg-sky-100 text-sky-800 border-sky-300",
    cardClass: "border-sky-200 bg-sky-50 text-sky-900",
    description: "優先出荷の検討対象ロット",
  },
  "1y_to_3y": {
    label: "1〜3年",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
    cardClass: "border-amber-200 bg-amber-50 text-amber-900",
    description: "販促・入替提案を推奨",
  },
  under_1y: {
    label: "1年未満",
    badgeClass: "bg-orange-100 text-orange-800 border-orange-300",
    cardClass: "border-orange-200 bg-orange-50 text-orange-900",
    description: "出荷・転用を急ぐロット",
  },
  expired: {
    label: "期限超過",
    badgeClass: "bg-red-100 text-red-800 border-red-300",
    cardClass: "border-red-200 bg-red-50 text-red-900",
    description: "出荷不可・廃棄確認対象",
  },
};

export function getRemainingShelfLifeDays(
  expiryDate: string | null | undefined,
  baseDate: string = getTodayString(),
): number | null {
  if (!expiryDate) return null;
  const exp = parseLocalDate(expiryDate);
  const base = parseLocalDate(baseDate);
  if (Number.isNaN(exp.getTime()) || Number.isNaN(base.getTime())) return null;
  const diffMs = exp.getTime() - base.getTime();
  return Math.floor(diffMs / (24 * 60 * 60 * 1000));
}

export function getRemainingShelfLifeMonths(
  expiryDate: string | null | undefined,
  baseDate: string = getTodayString(),
): number | null {
  const days = getRemainingShelfLifeDays(expiryDate, baseDate);
  if (days === null) return null;
  return roundQuantity(days / 30.4375, 1);
}

export function classifyShelfLifeAging(
  expiryDate: string | null | undefined,
  baseDate: string = getTodayString(),
): ShelfLifeAgingBucket {
  const days = getRemainingShelfLifeDays(expiryDate, baseDate);
  if (days === null || days < 0) return "expired";
  if (days < 365) return "under_1y";
  if (days < 365 * 3) return "1y_to_3y";
  if (days < 365 * 4) return "3y_to_4y";
  return "4y_plus";
}

export function formatRemainingShelfLife(
  expiryDate: string | null | undefined,
  baseDate: string = getTodayString(),
): string {
  const days = getRemainingShelfLifeDays(expiryDate, baseDate);
  if (days === null) return "期限未設定";
  if (days < 0) return `期限超過(${Math.abs(days)}日)`;
  if (days < 30) return `残${days}日`;
  const totalMonths = Math.floor(days / 30.4375);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  if (years === 0) return `残${months}ヶ月`;
  if (months === 0) return `残${years}年`;
  return `残${years}年${months}ヶ月`;
}

export type FefoCandidate = {
  lotCode: string;
  expiryDate: string;
  freeCs: number;
};

export type FefoAllocation = {
  lotCode: string;
  expiryDate: string;
  allocatedCs: number;
};

export function proposeFefoAllocation(params: {
  candidates: FefoCandidate[];
  requiredCs: number;
  minRemainingMonths?: number;
  baseDate?: string;
}): {
  allocations: FefoAllocation[];
  allocatedCs: number;
  shortageCs: number;
  excludedCount: number;
} {
  const baseDate = params.baseDate ?? getTodayString();
  const minMonths = Math.max(0, params.minRemainingMonths ?? 0);
  const required = Math.max(0, Math.floor(params.requiredCs));

  const sorted = [...params.candidates].sort((a, b) =>
    a.expiryDate.localeCompare(b.expiryDate),
  );

  let excludedCount = 0;
  const eligible = sorted.filter((c) => {
    if (c.freeCs <= 0) return false;
    const days = getRemainingShelfLifeDays(c.expiryDate, baseDate);
    if (days === null || days < 0) {
      excludedCount += 1;
      return false;
    }
    if (minMonths > 0) {
      const remMonths = getRemainingShelfLifeMonths(c.expiryDate, baseDate) ?? 0;
      if (remMonths < minMonths) {
        excludedCount += 1;
        return false;
      }
    }
    return true;
  });

  const allocations: FefoAllocation[] = [];
  let remaining = required;

  for (const cand of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, Math.floor(cand.freeCs));
    if (take <= 0) continue;
    allocations.push({
      lotCode: cand.lotCode,
      expiryDate: cand.expiryDate,
      allocatedCs: take,
    });
    remaining -= take;
  }

  const allocatedCs = required - remaining;
  return {
    allocations,
    allocatedCs,
    shortageCs: remaining,
    excludedCount,
  };
}

export function calculateRecommendedOrder(params: {
  shortageQty: number;
  shortageDate: string;
  unitSize?: number;
  leadTimeDays?: number;
  baseDate?: string;
}): {
  rawShortageQty: number;
  recommendedPacks: number;
  recommendedQty: number;
  recommendedOrderDate: string;
  isUrgent: boolean;
} {
  const baseDate = params.baseDate ?? getTodayString();
  const safeShortage = Math.max(0, params.shortageQty);
  const safeUnitSize = params.unitSize && params.unitSize > 0 ? params.unitSize : 1;
  const safeLeadTime = params.leadTimeDays && params.leadTimeDays > 0 ? Math.floor(params.leadTimeDays) : 7;

  const recommendedPacks = safeShortage > 0 ? Math.ceil(safeShortage / safeUnitSize) : 0;
  const recommendedQty = roundQuantity(recommendedPacks * safeUnitSize);
  const recommendedOrderDate = addDaysYMD(params.shortageDate, -safeLeadTime) || baseDate;
  const isUrgent = recommendedOrderDate <= baseDate;

  return {
    rawShortageQty: roundQuantity(safeShortage),
    recommendedPacks,
    recommendedQty,
    recommendedOrderDate,
    isUrgent,
  };
}

export type WeighingSheetRow = {
  itemId: string;
  itemName: string;
  itemType: "raw_material" | "material";
  unit: string;
  basisLabel: string;
  usageRate: number;
  requiredQty: number;
  unitSize: number;
  estimatedPacks: number;
};

export function buildWeighingSheet(params: {
  productionKg: number;
  plannedCs: number;
  boms: Array<{
    item_id: string;
    usage_rate: number;
    basis_type: string;
    item?: {
      name: string;
      item_type: "raw_material" | "material";
      unit: string;
      unit_size?: number | null;
    } | null;
  }>;
}): WeighingSheetRow[] {
  const kg = Math.max(0, Number(params.productionKg) || 0);
  const cs = Math.max(0, Number(params.plannedCs) || 0);

  return params.boms
    .filter((b) => b.item && b.usage_rate > 0)
    .map((b) => {
      const item = b.item!;
      const isByKg = b.basis_type === "production_qty";
      const requiredQty = roundQuantity((isByKg ? kg : cs) * b.usage_rate, 3);
      const unitSize = item.unit_size && item.unit_size > 0 ? item.unit_size : 1;
      return {
        itemId: b.item_id,
        itemName: item.name,
        itemType: item.item_type,
        unit: item.unit,
        basisLabel: isByKg ? "仕込量(kg)基準" : "製造数(c/s)基準",
        usageRate: b.usage_rate,
        requiredQty,
        unitSize,
        estimatedPacks: roundQuantity(requiredQty / unitSize, 2),
      };
    })
    .sort((a, b) => {
      if (a.itemType !== b.itemType) return a.itemType === "raw_material" ? -1 : 1;
      return a.itemName.localeCompare(b.itemName, "ja");
    });
}

export function calculateYieldMetrics(params: {
  plannedPcs: number;
  actualPcs: number;
}): {
  yieldPercent: number;
  variancePcs: number;
  status: "good" | "warning" | "low";
} {
  const planned = Math.max(0, Math.floor(params.plannedPcs));
  const actual = Math.max(0, Math.floor(params.actualPcs));
  if (planned <= 0) {
    return { yieldPercent: 0, variancePcs: actual, status: "good" };
  }
  const yieldPercent = roundQuantity((actual / planned) * 100, 1);
  const variancePcs = actual - planned;
  const status = yieldPercent >= 95 ? "good" : yieldPercent >= 85 ? "warning" : "low";
  return { yieldPercent, variancePcs, status };
}
