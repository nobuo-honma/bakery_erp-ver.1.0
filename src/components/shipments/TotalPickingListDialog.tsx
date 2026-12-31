"use client";

import { useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, ClipboardList, Printer } from "lucide-react";
import { parseLocalDate } from "@/lib/date-utils";
import { buildTotalPickingList } from "@/lib/shipment-workflow";
import type { ShipmentOrderGroup, ShipmentProductStock } from "@/components/shipments/types";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 選択した出荷予定日の全受注を「製品×FEFO推奨Lot」で合算したまとめピッキング表（#5）。
 */
export function TotalPickingListDialog({
  open,
  onOpenChange,
  orderGroups,
  stocksByProductId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderGroups: ShipmentOrderGroup[];
  stocksByProductId: Record<string, ShipmentProductStock[]>;
}) {
  const availableDates = useMemo(() => {
    const dates = orderGroups
      .map((g) => g.plannedShipDate)
      .filter(Boolean);
    return Array.from(new Set(dates)).sort((a, b) => a.localeCompare(b));
  }, [orderGroups]);

  const [selectedDate, setSelectedDate] = useState<string>("");
  const effectiveDate =
    selectedDate && (selectedDate === "__all__" || availableDates.includes(selectedDate))
      ? selectedDate === "__all__"
        ? ""
        : selectedDate
      : availableDates[0] || "";

  const picking = useMemo(
    () =>
      buildTotalPickingList({
        orderGroups,
        stocksByProductId,
        targetDate: effectiveDate,
      }),
    [orderGroups, stocksByProductId, effectiveDate],
  );

  const handlePrint = () => {
    const win = window.open("", "_blank", "width=960,height=720");
    if (!win) {
      window.print();
      return;
    }

    const titleDate = effectiveDate
      ? `${parseLocalDate(effectiveDate).toLocaleDateString("ja-JP")} 出荷予定分`
      : "全未出荷分";

    const rowsHtml = picking.rows
      .map((row) => {
        const lotsText =
          row.recommendedLots.length > 0
            ? row.recommendedLots
                .map(
                  (l) =>
                    `<div style="font-family:monospace;font-weight:700;">□ ${escapeHtml(l.lotCode)} : ${l.recommendedCs} c/s <span style="color:#64748b;font-weight:400;">(期限 ${escapeHtml(l.expiryDate)})</span></div>`,
                )
                .join("")
            : `<span style="color:#dc2626;font-weight:700;">引当可能在庫なし</span>`;

        const customersText = row.customers
          .map(
            (c) =>
              `<div>${escapeHtml(c.customerName)}${c.customerOrderNo ? ` (${escapeHtml(c.customerOrderNo)})` : ""}: <strong>${escapeHtml(c.formattedQty)}</strong></div>`,
          )
          .join("");

        return `<tr>
          <td style="border:1px solid #334155;padding:6px 8px;font-weight:700;">
            <div>${escapeHtml(row.productId)} ${escapeHtml(row.productName)}</div>
            <div style="font-size:10px;color:#475569;font-weight:400;">${escapeHtml(row.variantName)}</div>
          </td>
          <td style="border:1px solid #334155;padding:6px 8px;text-align:right;font-weight:900;font-size:14px;white-space:nowrap;">
            ${escapeHtml(row.formattedRequiredQty)}
            ${row.shortageCs > 0 ? `<div style="font-size:10px;color:#dc2626;">不足 ${row.shortageCs} c/s</div>` : ""}
          </td>
          <td style="border:1px solid #334155;padding:6px 8px;font-size:11px;">${lotsText}</td>
          <td style="border:1px solid #334155;padding:6px 8px;font-size:11px;">${customersText}</td>
          <td style="border:1px solid #334155;padding:6px 8px;text-align:center;width:44px;">□</td>
        </tr>`;
      })
      .join("");

    win.document.write(`<!doctype html>
      <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <title>まとめピッキング表 - ${escapeHtml(titleDate)}</title>
        <style>
          body { font-family: "Hiragino Sans", "Yu Gothic", sans-serif; color: #0f172a; margin: 12mm; }
          h1 { font-size: 20px; margin: 0 0 4px; }
          .meta { font-size: 12px; color: #475569; margin-bottom: 12px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th { background: #f1f5f9; border: 1px solid #334155; padding: 6px 8px; text-align: left; }
          @page { size: A4 landscape; margin: 10mm; }
        </style>
      </head>
      <body>
        <h1>まとめピッキングリスト（トータルピッキング）</h1>
        <div class="meta">対象: ${escapeHtml(titleDate)} ／ 対象受注: ${picking.orderCount}件 ／ 合計ケース: 約${picking.totalCs} c/s</div>
        <table>
          <thead>
            <tr>
              <th>製品</th>
              <th style="text-align:right;">合計必要数</th>
              <th>FEFO推奨取出Lot（チェック）</th>
              <th>出荷先別内訳</th>
              <th style="text-align:center;">完了</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </body>
      </html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[96vw] max-w-4xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 p-5 rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center justify-between gap-2 text-slate-900 dark:text-slate-100 pr-6">
            <span className="flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-indigo-600" />
              まとめピッキング表（同日出荷分）
            </span>
            <Button
              type="button"
              size="sm"
              onClick={handlePrint}
              disabled={picking.rows.length === 0}
              className="bg-slate-800 hover:bg-slate-900 text-white font-bold h-8 text-xs"
            >
              <Printer className="w-3.5 h-3.5 mr-1.5" /> A4印刷 / PDF
            </Button>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
              <span>出荷予定日:</span>
              <select
                value={selectedDate || availableDates[0] || "__all__"}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-8 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 text-xs font-bold"
              >
                {availableDates.map((d) => (
                  <option key={d} value={d}>
                    {parseLocalDate(d).toLocaleDateString("ja-JP")} 出荷予定
                  </option>
                ))}
                <option value="__all__">全未出荷分をまとめて表示</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <Badge variant="outline">対象受注: {picking.orderCount}件</Badge>
              <Badge variant="outline" className="text-blue-700 border-blue-300">
                合計: 約 {picking.totalCs} c/s
              </Badge>
              {picking.totalShortageProducts > 0 && (
                <Badge className="bg-red-100 text-red-800 border-none">
                  <AlertTriangle className="w-3 h-3 mr-1" />
                  在庫不足 {picking.totalShortageProducts}品目
                </Badge>
              )}
            </div>
          </div>

          {picking.rows.length === 0 ? (
            <div className="rounded-lg border border-dashed p-10 text-center text-sm text-slate-500">
              選択された出荷予定日の未出荷データはありません。
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  <tr>
                    <th className="p-2.5 text-left font-bold">製品</th>
                    <th className="p-2.5 text-right font-bold whitespace-nowrap">合計必要数</th>
                    <th className="p-2.5 text-left font-bold">FEFO推奨取出Lot</th>
                    <th className="p-2.5 text-left font-bold">出荷先別内訳</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {picking.rows.map((row) => (
                    <tr key={row.productId} className="bg-white dark:bg-slate-900">
                      <td className="p-2.5 align-top">
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          <span className="font-mono text-blue-700 dark:text-blue-400 mr-1">
                            {row.productId}
                          </span>
                          {row.productName}
                        </div>
                        {row.variantName && (
                          <div className="text-[11px] text-slate-500">{row.variantName}</div>
                        )}
                        <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                          現在庫: {row.formattedStockQty}
                        </div>
                      </td>
                      <td className="p-2.5 text-right align-top tabular-nums whitespace-nowrap">
                        <div className="font-black text-base text-slate-900 dark:text-slate-100">
                          {row.formattedRequiredQty}
                        </div>
                        {row.shortageCs > 0 && (
                          <div className="text-[10px] font-bold text-red-600 mt-0.5">
                            不足 {row.shortageCs} c/s
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 align-top space-y-1">
                        {row.recommendedLots.length > 0 ? (
                          row.recommendedLots.map((lot) => (
                            <div
                              key={lot.lotCode}
                              className="flex flex-wrap items-center gap-1.5 font-mono"
                            >
                              <span className="font-bold text-slate-900 dark:text-slate-100">
                                {lot.lotCode}
                              </span>
                              <span className="font-black text-blue-700 dark:text-blue-400">
                                {lot.recommendedCs} c/s
                              </span>
                              <span className="text-[10px] text-slate-400">
                                (期限 {lot.expiryDate})
                              </span>
                            </div>
                          ))
                        ) : (
                          <span className="text-red-600 font-bold">引当可能在庫なし</span>
                        )}
                      </td>
                      <td className="p-2.5 align-top space-y-0.5 text-slate-700 dark:text-slate-300">
                        {row.customers.map((c, idx) => (
                          <div key={idx} className="tabular-nums">
                            {c.customerName}
                            {c.customerOrderNo && (
                              <span className="text-slate-400 ml-1">({c.customerOrderNo})</span>
                            )}
                            : <span className="font-bold">{c.formattedQty}</span>
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <DialogFooter className="mt-4 border-t pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="font-bold">
            閉じる
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
