import { displayToPcs, formatCsAndP, pcsToDisplay, roundQuantity } from "@/lib/bom-calculator";
import { normalizeDateStr } from "@/lib/date-utils";
import { parseLotFromQrText } from "@/lib/erp-extensions";
import type { ShipmentItem } from "@/components/shipments/types";

export type ShipmentQrTarget =
  | { kind: "order"; customerOrderNo: string; shipDate?: string }
  | { kind: "orderId"; orderId: string; shipDate?: string }
  | { kind: "lot"; lotCode: string };

export type ShipmentSheetLotSummary = {
  lotCode: string;
  qtyCs: number;
  qtyPiece: number;
  totalPcs: number;
  sharePercent: number;
  formattedQty: string;
  shipDate: string;
};

export type ShipmentSheetProductSummary = {
  productId: string;
  productName: string;
  variantName: string;
  unitPerCs: number;
  orderedPcs: number;
  orderedCs: number;
  orderedP: number;
  hasOrderedQty: boolean;
  shippedTotalPcs: number;
  shippedCs: number;
  shippedP: number;
  variancePcs: number;
  status: "matched" | "short" | "over" | "unknown";
  formattedOrderedQty: string;
  formattedShippedQty: string;
  lots: ShipmentSheetLotSummary[];
};

export type OrderShipmentSheetSummary = {
  groupKey: string;
  customerOrderNo: string;
  customerName: string;
  shipDate: string;
  desiredShipDate: string;
  orderIds: string[];
  totalShippedCs: number;
  totalShippedP: number;
  totalLotEntries: number;
  products: ShipmentSheetProductSummary[];
};

/**
 * 既存の出荷管理票(YO-29)と同じルールで order_id のグループプレフィックスを取り出す。
 */
export function getOrderGroupPrefix(orderId: string): string {
  const clean = orderId.trim();
  const parts = clean.split("-");
  return parts.length > 3 ? parts.slice(0, 3).join("-") : clean;
}

/**
 * 出荷管理票(YO-29)のQRコードに埋め込む URL を生成する。
 * スマホ標準カメラで読み取ると /shipments/sheet がそのまま開く。
 */
export function buildShipmentSheetQrPayload(params: {
  origin?: string;
  basePath?: string;
  customerOrderNo?: string;
  shipDate?: string;
  orderId?: string;
}): string {
  const search = new URLSearchParams();
  const orderNo = params.customerOrderNo?.trim() ?? "";
  const orderId = params.orderId?.trim() ?? "";
  const dateOnly = normalizeDateStr(params.shipDate?.split("T")[0]);

  if (orderNo) {
    search.set("order", orderNo);
  } else if (orderId) {
    search.set("orderId", getOrderGroupPrefix(orderId));
  } else {
    return "";
  }

  if (dateOnly) {
    search.set("date", dateOnly);
  }

  const normalizedBase = (params.basePath ?? "").replace(/\/+$/, "");
  const path = `${normalizedBase}/shipments/sheet?${search.toString()}`;
  if (params.origin && params.origin.startsWith("http")) {
    return `${params.origin.replace(/\/+$/, "")}${path}`;
  }
  return path;
}

/**
 * QRコード・バーコード・手入力文字列から出荷管理表の検索対象を判定する。
 * 対応形式:
 * 1. /shipments/sheet?order=...&date=... (または orderId=... / lot=...)
 * 2. /traceability?lot=... （既存の現品票・パレット札QR）
 * 3. JSON ({ orderNo / customer_order_no / orderId / lot })
 * 4. プレーン Lot番号 / キープサンプル複数行ラベル
 */
export function parseShipmentQrTarget(rawValue: string): ShipmentQrTarget | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const parseQueryParams = (qs: string): ShipmentQrTarget | null => {
    const params = new URLSearchParams(qs);
    const orderNo = params.get("order")?.trim() ?? "";
    const orderId = params.get("orderId")?.trim() ?? "";
    const lot = params.get("lot")?.trim() ?? "";
    const date = normalizeDateStr(params.get("date")?.split("T")[0]) || undefined;

    if (orderNo) return { kind: "order", customerOrderNo: orderNo, shipDate: date };
    if (orderId) return { kind: "orderId", orderId, shipDate: date };
    if (lot) return { kind: "lot", lotCode: lot };
    return null;
  };

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const url = new URL(trimmed);
      const fromUrl = parseQueryParams(url.search);
      if (fromUrl) return fromUrl;
    } catch {
      // URL解析に失敗した場合は後続のフォールバックへ進む
    }
  }

  const qIndex = trimmed.indexOf("?");
  if (qIndex >= 0) {
    const queryPart = trimmed.slice(qIndex + 1).split("#")[0] ?? "";
    const fromQuery = parseQueryParams(queryPart);
    if (fromQuery) return fromQuery;
  }

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const orderNo =
        typeof parsed.orderNo === "string"
          ? parsed.orderNo.trim()
          : typeof parsed.customer_order_no === "string"
            ? parsed.customer_order_no.trim()
            : typeof parsed.order === "string"
              ? parsed.order.trim()
              : "";
      const orderId = typeof parsed.orderId === "string" ? parsed.orderId.trim() : "";
      const date =
        typeof parsed.date === "string"
          ? normalizeDateStr(parsed.date.split("T")[0]) || undefined
          : undefined;
      if (orderNo) return { kind: "order", customerOrderNo: orderNo, shipDate: date };
      if (orderId) return { kind: "orderId", orderId, shipDate: date };
      const lot = parsed.lot ?? parsed.lotCode ?? parsed.lot_code;
      if (typeof lot === "string" && lot.trim()) {
        return { kind: "lot", lotCode: lot.trim() };
      }
    } catch {
      // JSON解析に失敗した場合は後続のフォールバックへ進む
    }
  }

  const lotCode = parseLotFromQrText(trimmed);
  if (lotCode) {
    return { kind: "lot", lotCode };
  }
  return null;
}

/**
 * 出荷実績リストを受注グループ（注番+出荷日、または order_id プレフィックス+出荷日）ごとに集計し、
 * 製品別の受注数 vs 出荷合計と、各ロットの数量・構成比を返す。
 */
export function buildOrderShipmentSheetSummaries(
  shipments: ShipmentItem[],
): OrderShipmentSheetSummary[] {
  const groups = new Map<string, ShipmentItem[]>();

  for (const s of shipments) {
    const shipDateOnly = s.ship_date ? s.ship_date.split("T")[0] : "";
    const orderNo = s.orders?.customer_order_no?.trim() ?? "";
    const key = orderNo
      ? `ord:${orderNo}|${shipDateOnly}`
      : `oid:${getOrderGroupPrefix(s.order_id)}|${shipDateOnly}`;
    const list = groups.get(key) ?? [];
    list.push(s);
    groups.set(key, list);
  }

  const summaries: OrderShipmentSheetSummary[] = [];

  for (const [groupKey, rows] of groups.entries()) {
    const first = rows[0];
    const orderIdsSet = new Set<string>();
    const productMap = new Map<
      string,
      {
        productId: string;
        productName: string;
        variantName: string;
        unitPerCs: number;
        orderedPcsByOrderId: Map<string, number>;
        lots: Map<
          string,
          { lotCode: string; qtyCs: number; qtyPiece: number; shipDate: string }
        >;
      }
    >();

    for (const s of rows) {
      orderIdsSet.add(s.order_id);
      const productId = s.orders?.product_id || "unknown";
      const unitPerCs =
        s.orders?.products?.unit_per_cs && s.orders.products.unit_per_cs > 0
          ? s.orders.products.unit_per_cs
          : 24;

      const existingProduct = productMap.get(productId) ?? {
        productId,
        productName: s.orders?.products?.name || productId,
        variantName: s.orders?.products?.variant_name || "",
        unitPerCs,
        orderedPcsByOrderId: new Map<string, number>(),
        lots: new Map(),
      };

      const orderQty = Number(s.orders?.quantity);
      if (Number.isFinite(orderQty) && orderQty > 0 && !existingProduct.orderedPcsByOrderId.has(s.order_id)) {
        existingProduct.orderedPcsByOrderId.set(s.order_id, Math.round(orderQty));
      }

      const lotCode = s.lot_code?.trim() || "(Lot未設定)";
      const existingLot = existingProduct.lots.get(lotCode) ?? {
        lotCode,
        qtyCs: 0,
        qtyPiece: 0,
        shipDate: s.ship_date,
      };
      existingLot.qtyCs += Number(s.qty_cs) || 0;
      existingLot.qtyPiece += Number(s.qty_piece) || 0;
      if (s.ship_date > existingLot.shipDate) {
        existingLot.shipDate = s.ship_date;
      }
      existingProduct.lots.set(lotCode, existingLot);
      productMap.set(productId, existingProduct);
    }

    let totalShippedCs = 0;
    let totalShippedP = 0;
    let totalLotEntries = 0;

    const products: ShipmentSheetProductSummary[] = Array.from(productMap.values()).map((p) => {
      const orderedPcs = Array.from(p.orderedPcsByOrderId.values()).reduce(
        (sum, qty) => sum + qty,
        0,
      );
      const hasOrderedQty = p.orderedPcsByOrderId.size > 0;
      const orderedDisp = pcsToDisplay(orderedPcs, p.unitPerCs);

      const rawLots = Array.from(p.lots.values()).map((l) => {
        const totalPcs = displayToPcs(l.qtyCs, l.qtyPiece, p.unitPerCs);
        const norm = pcsToDisplay(totalPcs, p.unitPerCs);
        return {
          lotCode: l.lotCode,
          qtyCs: norm.cs,
          qtyPiece: norm.p,
          totalPcs,
          shipDate: l.shipDate,
        };
      });

      const shippedTotalPcs = rawLots.reduce((sum, l) => sum + l.totalPcs, 0);
      const shippedDisp = pcsToDisplay(shippedTotalPcs, p.unitPerCs);
      const variancePcs = hasOrderedQty ? shippedTotalPcs - orderedPcs : 0;

      const status: ShipmentSheetProductSummary["status"] = !hasOrderedQty
        ? "unknown"
        : variancePcs === 0
          ? "matched"
          : variancePcs < 0
            ? "short"
            : "over";

      const lots: ShipmentSheetLotSummary[] = rawLots
        .map((l) => ({
          ...l,
          sharePercent:
            shippedTotalPcs > 0 ? roundQuantity((l.totalPcs / shippedTotalPcs) * 100, 1) : 0,
          formattedQty: formatCsAndP(l.qtyCs, l.qtyPiece),
        }))
        .sort((a, b) => a.lotCode.localeCompare(b.lotCode, "ja"));

      totalShippedCs += shippedDisp.cs;
      totalShippedP += shippedDisp.p;
      totalLotEntries += lots.length;

      return {
        productId: p.productId,
        productName: p.productName,
        variantName: p.variantName,
        unitPerCs: p.unitPerCs,
        orderedPcs,
        orderedCs: orderedDisp.cs,
        orderedP: orderedDisp.p,
        hasOrderedQty,
        shippedTotalPcs,
        shippedCs: shippedDisp.cs,
        shippedP: shippedDisp.p,
        variancePcs,
        status,
        formattedOrderedQty: hasOrderedQty ? formatCsAndP(orderedDisp.cs, orderedDisp.p) : "-",
        formattedShippedQty: formatCsAndP(shippedDisp.cs, shippedDisp.p),
        lots,
      };
    });

    products.sort((a, b) => a.productId.localeCompare(b.productId, "ja"));

    summaries.push({
      groupKey,
      customerOrderNo: first.orders?.customer_order_no?.trim() || "",
      customerName: first.orders?.customers?.name || "",
      shipDate: first.ship_date,
      desiredShipDate: first.orders?.desired_ship_date || "",
      orderIds: Array.from(orderIdsSet),
      totalShippedCs,
      totalShippedP,
      totalLotEntries,
      products,
    });
  }

  summaries.sort((a, b) => b.shipDate.localeCompare(a.shipDate));
  return summaries;
}
