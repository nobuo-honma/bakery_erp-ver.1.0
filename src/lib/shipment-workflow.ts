import { displayToPcs, formatCsAndP, pcsToDisplay } from "@/lib/bom-calculator";
import { parseLocalDate } from "@/lib/date-utils";

export type OrderReadinessStatus = "ready" | "in_production" | "shortage";

export type OrderReadinessItem = {
  id: string;
  product_id: string;
  quantity: number;
  status?: string | null;
  products?: {
    name?: string | null;
    variant_name?: string | null;
    unit_per_cs?: number | null;
  } | null;
};

export type OrderReadinessResult = {
  status: OrderReadinessStatus;
  label: string;
  shortageItemCount: number;
  totalShortagePcs: number;
};

/**
 * 受注グループ内の全品目が現在庫（製品在庫）で充足できるかを判定する（#1）。
 * - 全品目が充足 → "ready"（出荷準備OK）
 * - 不足があり、受注ステータスに in_production がある → "in_production"（製造中・入荷待ち）
 * - 不足があり、まだ製造着手していない → "shortage"（在庫不足・要製造）
 */
export function evaluateOrderReadiness({
  items,
  stockByProductId,
  hasProductionPlan = false,
}: {
  items: OrderReadinessItem[];
  stockByProductId: Record<string, number>;
  hasProductionPlan?: boolean;
}): OrderReadinessResult {
  if (items.length === 0) {
    return { status: "ready", label: "出荷準備OK", shortageItemCount: 0, totalShortagePcs: 0 };
  }

  let shortageItemCount = 0;
  let totalShortagePcs = 0;
  const requiredByProduct = new Map<string, number>();

  for (const item of items) {
    const prev = requiredByProduct.get(item.product_id) ?? 0;
    requiredByProduct.set(item.product_id, prev + Math.max(0, Number(item.quantity) || 0));
  }

  for (const [productId, requiredPcs] of requiredByProduct.entries()) {
    const availablePcs = Math.max(0, Number(stockByProductId[productId]) || 0);
    if (availablePcs < requiredPcs) {
      shortageItemCount += 1;
      totalShortagePcs += requiredPcs - availablePcs;
    }
  }

  if (shortageItemCount === 0) {
    return {
      status: "ready",
      label: "出荷準備OK",
      shortageItemCount: 0,
      totalShortagePcs: 0,
    };
  }

  const isInProduction =
    hasProductionPlan || items.some((item) => item.status === "in_production");
  if (isInProduction) {
    return {
      status: "in_production",
      label: "製造中・入荷待ち",
      shortageItemCount,
      totalShortagePcs,
    };
  }

  return {
    status: "shortage",
    label: "在庫不足（要製造）",
    shortageItemCount,
    totalShortagePcs,
  };
}

/**
 * 出荷予定日が基準日の属する月より前かどうかを判定する（#2 前月繰越バッジ用）。
 */
export function isCarriedOverFromPreviousMonth(
  plannedShipDate: string | null | undefined,
  baseDateYmd: string,
): boolean {
  if (!plannedShipDate) return false;
  const target = parseLocalDate(plannedShipDate);
  const base = parseLocalDate(baseDateYmd);
  if (Number.isNaN(target.getTime()) || Number.isNaN(base.getTime())) return false;
  const monthStart = new Date(base.getFullYear(), base.getMonth(), 1);
  monthStart.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return target < monthStart;
}

export type AllocationCompletenessResult = {
  hasAnyInput: boolean;
  allFulfilled: boolean;
  isPartial: boolean;
  isOverOrdered: boolean;
  totalOrderedPcs: number;
  totalInputPcs: number;
  totalShortagePcs: number;
  shortageLines: Array<{
    orderId: string;
    productId: string;
    productName: string;
    shortagePcs: number;
    formattedShortage: string;
  }>;
};

/**
 * 引当入力が受注数に対して全数一致しているか／分納（不足）かを判定する（#2 分納ミス防止）。
 */
export function evaluateAllocationCompleteness({
  orders,
  groupedStocks,
  shipInputs,
}: {
  orders: Array<{
    id: string;
    product_id: string;
    quantity: number;
    products?: { name?: string | null; unit_per_cs?: number | null } | null;
  }>;
  groupedStocks: Record<string, Array<{ id: string }>>;
  shipInputs: Record<string, { cs: number | ""; p: number | "" }>;
}): AllocationCompletenessResult {
  let totalOrderedPcs = 0;
  let totalInputPcs = 0;
  let totalShortagePcs = 0;
  let hasAnyInput = false;
  let isOverOrdered = false;
  const shortageLines: AllocationCompletenessResult["shortageLines"] = [];

  for (const order of orders) {
    const unitPerCs = order.products?.unit_per_cs || 24;
    const orderedPcs = Math.max(0, Number(order.quantity) || 0);
    const stocks = groupedStocks[order.product_id] ?? [];

    const orderInputPcs = stocks.reduce((sum, stock) => {
      const inp = shipInputs[stock.id];
      const cs = Number(inp?.cs) || 0;
      const p = Number(inp?.p) || 0;
      if (cs > 0 || p > 0) hasAnyInput = true;
      return sum + displayToPcs(cs, p, unitPerCs);
    }, 0);

    totalOrderedPcs += orderedPcs;
    totalInputPcs += orderInputPcs;

    if (orderInputPcs < orderedPcs) {
      const shortagePcs = orderedPcs - orderInputPcs;
      totalShortagePcs += shortagePcs;
      const d = pcsToDisplay(shortagePcs, unitPerCs);
      shortageLines.push({
        orderId: order.id,
        productId: order.product_id,
        productName: order.products?.name || order.product_id,
        shortagePcs,
        formattedShortage: formatCsAndP(d.cs, d.p),
      });
    } else if (orderInputPcs > orderedPcs) {
      isOverOrdered = true;
    }
  }

  const allFulfilled = hasAnyInput && totalShortagePcs === 0 && orders.length > 0;
  const isPartial = hasAnyInput && totalShortagePcs > 0;

  return {
    hasAnyInput,
    allFulfilled,
    isPartial,
    isOverOrdered,
    totalOrderedPcs,
    totalInputPcs,
    totalShortagePcs,
    shortageLines,
  };
}

export type PickingOrderGroupInput = {
  groupId: string;
  customerOrderNo: string;
  customerName: string;
  plannedShipDate: string;
  items: Array<{
    id: string;
    product_id: string;
    quantity: number;
    products?: {
      name?: string | null;
      variant_name?: string | null;
      unit_per_cs?: number | null;
    } | null;
  }>;
};

export type PickingStockInput = {
  id: string;
  product_id: string;
  lot_code: string;
  expiry_date: string;
  total_pieces: number;
};

export type TotalPickingLotRecommendation = {
  lotCode: string;
  expiryDate: string;
  recommendedCs: number;
  stockCs: number;
};

export type TotalPickingCustomerBreakdown = {
  customerName: string;
  customerOrderNo: string;
  plannedShipDate: string;
  qtyPcs: number;
  formattedQty: string;
};

export type TotalPickingRow = {
  productId: string;
  productName: string;
  variantName: string;
  unitPerCs: number;
  totalRequiredPcs: number;
  requiredCs: number;
  formattedRequiredQty: string;
  totalStockPcs: number;
  formattedStockQty: string;
  shortageCs: number;
  recommendedLots: TotalPickingLotRecommendation[];
  customers: TotalPickingCustomerBreakdown[];
};

export type TotalPickingListResult = {
  targetDate: string;
  orderCount: number;
  totalCs: number;
  totalShortageProducts: number;
  rows: TotalPickingRow[];
};

/**
 * 同じ出荷予定日（または全未出荷分）の受注を製品別に合算し、
 * FEFO（賞味期限の早い順）で推奨取出ロットを算出する（#5 まとめピッキング表）。
 */
export function buildTotalPickingList({
  orderGroups,
  stocksByProductId,
  targetDate = "",
}: {
  orderGroups: PickingOrderGroupInput[];
  stocksByProductId: Record<string, PickingStockInput[]>;
  targetDate?: string;
}): TotalPickingListResult {
  const filteredGroups = targetDate
    ? orderGroups.filter((g) => g.plannedShipDate === targetDate)
    : orderGroups;

  const map = new Map<
    string,
    {
      productId: string;
      productName: string;
      variantName: string;
      unitPerCs: number;
      totalRequiredPcs: number;
      customers: TotalPickingCustomerBreakdown[];
    }
  >();

  for (const group of filteredGroups) {
    for (const item of group.items) {
      const unitPerCs = item.products?.unit_per_cs || 24;
      const qtyPcs = Math.max(0, Number(item.quantity) || 0);
      if (qtyPcs <= 0) continue;

      const d = pcsToDisplay(qtyPcs, unitPerCs);
      const existing = map.get(item.product_id);
      const customerEntry: TotalPickingCustomerBreakdown = {
        customerName: group.customerName,
        customerOrderNo: group.customerOrderNo,
        plannedShipDate: group.plannedShipDate,
        qtyPcs,
        formattedQty: formatCsAndP(d.cs, d.p),
      };

      if (existing) {
        existing.totalRequiredPcs += qtyPcs;
        existing.customers.push(customerEntry);
      } else {
        map.set(item.product_id, {
          productId: item.product_id,
          productName: item.products?.name || item.product_id,
          variantName: item.products?.variant_name || "",
          unitPerCs,
          totalRequiredPcs: qtyPcs,
          customers: [customerEntry],
        });
      }
    }
  }

  let totalCs = 0;
  let totalShortageProducts = 0;
  const rows: TotalPickingRow[] = [];

  for (const entry of map.values()) {
    const reqDisp = pcsToDisplay(entry.totalRequiredPcs, entry.unitPerCs);
    const requiredCs = Math.ceil(entry.totalRequiredPcs / entry.unitPerCs);
    totalCs += requiredCs;

    const productStocks = [...(stocksByProductId[entry.productId] ?? [])]
      .filter((s) => s.total_pieces > 0)
      .sort((a, b) => (a.expiry_date || "").localeCompare(b.expiry_date || ""));

    const totalStockPcs = productStocks.reduce((sum, s) => sum + (Number(s.total_pieces) || 0), 0);
    const stockDisp = pcsToDisplay(totalStockPcs, entry.unitPerCs);

    let remainCs = requiredCs;
    const recommendedLots: TotalPickingLotRecommendation[] = [];

    for (const stock of productStocks) {
      if (remainCs <= 0) break;
      const stockCs = Math.floor(stock.total_pieces / entry.unitPerCs);
      if (stockCs <= 0) continue;
      const takeCs = Math.min(stockCs, remainCs);
      recommendedLots.push({
        lotCode: stock.lot_code,
        expiryDate: stock.expiry_date,
        recommendedCs: takeCs,
        stockCs,
      });
      remainCs -= takeCs;
    }

    const shortageCs = Math.max(0, remainCs);
    if (shortageCs > 0) totalShortageProducts += 1;

    rows.push({
      productId: entry.productId,
      productName: entry.productName,
      variantName: entry.variantName,
      unitPerCs: entry.unitPerCs,
      totalRequiredPcs: entry.totalRequiredPcs,
      requiredCs,
      formattedRequiredQty: formatCsAndP(reqDisp.cs, reqDisp.p),
      totalStockPcs,
      formattedStockQty: formatCsAndP(stockDisp.cs, stockDisp.p),
      shortageCs,
      recommendedLots,
      customers: entry.customers,
    });
  }

  rows.sort((a, b) => a.productId.localeCompare(b.productId, "ja"));

  return {
    targetDate,
    orderCount: filteredGroups.length,
    totalCs,
    totalShortageProducts,
    rows,
  };
}
