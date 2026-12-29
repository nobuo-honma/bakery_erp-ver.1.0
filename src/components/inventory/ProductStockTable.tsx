"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ClipboardEdit } from "lucide-react";
import {
  AGING_META,
  classifyShelfLifeAging,
  formatRemainingShelfLife,
  type ShelfLifeAgingBucket,
} from "@/lib/bakery-domain";
import type { AdjustmentModalState, ProductStock } from "@/components/inventory/types";

const AGING_ORDER: ShelfLifeAgingBucket[] = ["4y_plus", "3y_to_4y", "1y_to_3y", "under_1y", "expired"];

export function ProductStockTable({
  productStocks,
  canEdit,
  isBatchMode,
  batchInputs,
  setBatchInputs,
  onOpenAdjustment,
}: {
  productStocks: ProductStock[];
  canEdit: boolean;
  isBatchMode: boolean;
  batchInputs: Record<string, number | "">;
  setBatchInputs: React.Dispatch<React.SetStateAction<Record<string, number | "">>>;
  onOpenAdjustment: (modal: AdjustmentModalState) => void;
}) {
  const [agingFilter, setAgingFilter] = useState<"all" | ShelfLifeAgingBucket>("all");

  const agingSummary = useMemo(() => {
    const counts: Record<ShelfLifeAgingBucket, { lots: number; pieces: number }> = {
      "4y_plus": { lots: 0, pieces: 0 },
      "3y_to_4y": { lots: 0, pieces: 0 },
      "1y_to_3y": { lots: 0, pieces: 0 },
      under_1y: { lots: 0, pieces: 0 },
      expired: { lots: 0, pieces: 0 },
    };
    for (const s of productStocks) {
      const bucket = classifyShelfLifeAging(s.expiry_date);
      counts[bucket].lots += 1;
      counts[bucket].pieces += s.total_pieces;
    }
    return counts;
  }, [productStocks]);

  const filteredStocks = useMemo(() => {
    if (agingFilter === "all") return productStocks;
    return productStocks.filter((s) => classifyShelfLifeAging(s.expiry_date) === agingFilter);
  }, [productStocks, agingFilter]);

  return (
    <>
      <div className="mb-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <button
          type="button"
          onClick={() => setAgingFilter("all")}
          className={`rounded-lg border p-2.5 text-left transition-all ${
            agingFilter === "all"
              ? "border-slate-800 bg-slate-800 text-white shadow-sm"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <div className="text-[11px] font-bold opacity-80">すべて</div>
          <div className="text-lg font-black leading-tight mt-0.5">{productStocks.length} Lot</div>
        </button>
        {AGING_ORDER.map((bucket) => {
          const meta = AGING_META[bucket];
          const stat = agingSummary[bucket];
          const active = agingFilter === bucket;
          return (
            <button
              key={bucket}
              type="button"
              onClick={() => setAgingFilter(bucket)}
              className={`rounded-lg border p-2.5 text-left transition-all ${meta.cardClass} ${
                active ? "ring-2 ring-slate-800 shadow-sm" : "opacity-85 hover:opacity-100"
              }`}
            >
              <div className="text-[11px] font-bold">{meta.label}</div>
              <div className="text-lg font-black leading-tight mt-0.5">{stat.lots} Lot</div>
              <div className="text-[10px] opacity-80">{stat.pieces.toLocaleString()} P</div>
            </button>
          );
        })}
      </div>

      <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <Table className="min-w-250 w-full border-collapse">
          <TableHeader className="bg-slate-50/80 border-b border-slate-200">
            <TableRow>
              <TableHead className="w-32 pl-4 text-slate-600 font-bold">Lot 番号</TableHead>
              <TableHead className="text-slate-600 font-bold">製品名</TableHead>
              <TableHead className="w-32 text-center text-slate-600 font-bold">有効期限</TableHead>
              <TableHead className="text-right w-44 text-slate-600 font-bold">
                現在庫 (総バラ数)
              </TableHead>
              <TableHead className="text-right w-44 text-slate-600 font-bold">
                ケース換算 (入数)
              </TableHead>
              <TableHead className="w-28 text-center pr-4 text-slate-600 font-bold">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredStocks.map((stock) => {
              const u = stock.products.unit_per_cs || 24;
              const isChanged =
                isBatchMode &&
                batchInputs[stock.id] !== undefined &&
                Number(batchInputs[stock.id]) !== stock.total_pieces;
              const displayQty =
                isBatchMode && batchInputs[stock.id] !== undefined
                  ? Number(batchInputs[stock.id])
                  : stock.total_pieces;

              const finalDisplayQty = Math.round(displayQty);
              const cs = Math.floor(finalDisplayQty / u);
              const pc = finalDisplayQty % u;
              const agingBucket = classifyShelfLifeAging(stock.expiry_date);
              const agingMeta = AGING_META[agingBucket];

              return (
                <TableRow
                  key={stock.id}
                  className={`${
                    isChanged ? "bg-amber-50/70 hover:bg-amber-100/50" : "hover:bg-slate-50/70"
                  } border-b border-slate-100 transition-colors`}
                >
                  <TableCell className="font-mono text-xs font-bold pl-4 text-slate-700">
                    {stock.lot_code}
                  </TableCell>
                  <TableCell className="font-bold text-slate-800">
                    {stock.products.name}
                    <span className="text-xs font-normal text-slate-500 ml-2">
                      ({stock.products.variant_name})
                    </span>
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs text-slate-600 font-medium">
                    <div>{stock.expiry_date}</div>
                    <Badge variant="outline" className={`mt-1 text-[10px] py-0 px-1.5 ${agingMeta.badgeClass}`}>
                      {formatRemainingShelfLife(stock.expiry_date)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {isBatchMode ? (
                      <div className="flex justify-end items-center gap-2">
                        <Input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          value={batchInputs[stock.id] !== undefined ? batchInputs[stock.id] : ""}
                          onChange={(e: ChangeEvent<HTMLInputElement>) => {
                            const value = e.currentTarget.value;
                            setBatchInputs((prev) => ({
                              ...prev,
                              [stock.id]:
                                value === ""
                                  ? ""
                                  : Math.max(0, Math.floor(Number(value) || 0)),
                            }));
                          }}
                          className={`w-28 text-right font-mono font-bold h-9 ${
                            isChanged
                              ? "border-amber-400 bg-white ring-2 ring-amber-200"
                              : "border-slate-300 shadow-sm"
                          }`}
                        />
                        <span className="text-xs font-normal text-slate-500 w-8 text-left">P</span>
                      </div>
                    ) : (
                      <span className="font-mono font-bold text-slate-900 text-lg">
                        {finalDisplayQty.toLocaleString()}
                        <span className="text-xs font-normal text-slate-500 ml-1">P</span>
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono font-bold text-blue-700 bg-blue-50/20">
                    {cs.toLocaleString()} <span className="text-xs font-normal text-slate-500">c/s</span>
                    {pc > 0 ? (
                      <>
                        <span className="mx-1 text-slate-300">/</span>
                        {pc} <span className="text-xs font-normal text-slate-500">p</span>
                      </>
                    ) : (
                      ""
                    )}
                    <span className="text-[9px] font-normal text-slate-400 block mt-0.5">
                      ({u}入)
                    </span>
                  </TableCell>
                  <TableCell className="text-center pr-4">
                    {canEdit && (
                      <Button
                        disabled={isBatchMode}
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          onOpenAdjustment({
                            isOpen: true,
                            type: "product",
                            targetId: stock.id,
                            targetName: `${stock.products.name} (${stock.products.variant_name})`,
                            currentQty: stock.total_pieces,
                            unit: "ピース",
                            lotCode: stock.lot_code,
                            productId: stock.product_id,
                          })
                        }
                        className="h-8 border-slate-200 text-slate-700 hover:bg-slate-50"
                      >
                        <ClipboardEdit className="w-3.5 h-3.5 mr-1" /> 個別調整
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="block md:hidden space-y-3 pb-24">
        {filteredStocks.map((stock) => {
          const u = stock.products.unit_per_cs || 24;
          const isChanged =
            isBatchMode &&
            batchInputs[stock.id] !== undefined &&
            Number(batchInputs[stock.id]) !== stock.total_pieces;
          const displayQty =
            isBatchMode && batchInputs[stock.id] !== undefined
              ? Number(batchInputs[stock.id])
              : stock.total_pieces;

          const finalDisplayQty = Math.round(displayQty);
          const cs = Math.floor(finalDisplayQty / u);
          const pc = finalDisplayQty % u;
          const agingMeta = AGING_META[classifyShelfLifeAging(stock.expiry_date)];

          return (
            <Card
              key={stock.id}
              className={`p-4 shadow-sm border ${
                isChanged ? "bg-amber-50/50 border-amber-300" : "border-slate-200"
              }`}
            >
              <div className="font-bold text-slate-800 leading-snug">
                {stock.products.name} ({stock.products.variant_name})
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1 flex justify-between items-center gap-2">
                <span>Lot: {stock.lot_code}</span>
                <span className="flex items-center gap-1.5">
                  <span>期限: {stock.expiry_date}</span>
                  <Badge variant="outline" className={`text-[10px] py-0 px-1.5 ${agingMeta.badgeClass}`}>
                    {formatRemainingShelfLife(stock.expiry_date)}
                  </Badge>
                </span>
              </div>

              {isBatchMode ? (
                <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-inner mt-2 flex flex-col gap-1.5">
                  <div className="text-xs font-bold text-slate-500">実在庫入力 (バラP単位)</div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      step="1"
                      value={batchInputs[stock.id] !== undefined ? batchInputs[stock.id] : ""}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        const value = e.currentTarget.value;
                        setBatchInputs((prev) => ({
                          ...prev,
                          [stock.id]:
                            value === ""
                              ? ""
                              : Math.max(0, Math.floor(Number(value) || 0)),
                        }));
                      }}
                      className="text-right font-mono font-bold text-xl h-11 border-slate-300"
                    />
                    <span className="font-medium text-slate-600 text-sm">P</span>
                  </div>
                </div>
              ) : (
                <div className="flex justify-between items-end border-t border-slate-100 pt-2.5 mt-3">
                  <div>
                    <div className="text-[10px] text-slate-400 font-bold">ケース換算 ({u}入)</div>
                    <div className="text-base font-bold text-blue-800 bg-blue-50/50 px-2 py-0.5 rounded inline-block mt-0.5">
                      {cs} <span className="text-xs font-normal">c/s</span>{" "}
                      {pc > 0 ? ` ${pc} p` : ""}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-400 font-bold">総計</div>
                    <div className="font-mono font-bold text-slate-700">
                      {finalDisplayQty.toLocaleString()}{" "}
                      <span className="text-xs font-normal text-slate-500">P</span>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}

