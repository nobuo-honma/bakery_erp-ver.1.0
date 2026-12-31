"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Truck, Loader2, Lock, FileText, QrCode, ClipboardList, CheckCircle2, AlertTriangle, Factory, Printer, X } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { displayToPcs, formatCsAndP, pcsToDisplay } from "@/lib/bom-calculator";
import { getTodayString, parseLocalDate } from "@/lib/date-utils";
import { processShipmentTx, type ShipmentLineInput } from "@/lib/erp-transactions";
import { ShipmentPrintView } from "@/components/shipments/ShipmentPrintView";
import { ShipmentAllocationPanel } from "@/components/shipments/ShipmentAllocationPanel";
import { TotalPickingListDialog } from "@/components/shipments/TotalPickingListDialog";
import { buildShipmentSheetQrPayload } from "@/lib/shipment-sheet";
import {
  evaluateAllocationCompleteness,
  evaluateOrderReadiness,
  isCarriedOverFromPreviousMonth,
} from "@/lib/shipment-workflow";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useFeedback } from "@/components/ui/feedback";
import type {
  ShipmentItem,
  ShipmentOrder,
  ShipmentOrderGroup,
  ShipmentProductStock,
} from "@/components/shipments/types";

export default function ShipmentsPage() {
  const { canEdit } = useAuth();
  const { notify } = useFeedback();
  const [viewMode, setViewMode] = useState<"list" | "print">("list");
  const [loading, setLoading] = useState(true);

  const [orderGroups, setOrderGroups] = useState<ShipmentOrderGroup[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<ShipmentOrderGroup | null>(null);
  const [groupedStocks, setGroupedStocks] = useState<Record<string, ShipmentProductStock[]>>({});
  const [allStocksByProductId, setAllStocksByProductId] = useState<
    Record<string, ShipmentProductStock[]>
  >({});
  const [shipments, setShipments] = useState<ShipmentItem[]>([]);

  const [filterPrintDate, setFilterPrintDate] = useState<string>("");
  const [shipInputs, setShipInputs] = useState<Record<string, { cs: number | ""; p: number | "" }>>(
    {},
  );
  const [shipDate, setShipDate] = useState(getTodayString);
  const [shipTime, setShipTime] = useState("13:00");
  const [isOrderCompleted, setIsOrderCompleted] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [pickingOpen, setPickingOpen] = useState(false);
  const [partialConfirmOpen, setPartialConfirmOpen] = useState(false);
  const [lastConfirmed, setLastConfirmed] = useState<{
    customerName: string;
    customerOrderNo: string;
    shipDate: string;
    orderId: string;
    lineCount: number;
  } | null>(null);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    if (!isSupabaseConfigured) {
      setOrderGroups([]);
      setShipments([]);
      setLoading(false);
      return;
    }
    try {
    const [{ data }, { data: allStockData }] = await Promise.all([
      supabase
        .from("orders")
        .select("*, customers(name), products(name, variant_name, unit_per_cs)")
        .in("status", ["received", "in_production"])
        .order("planned_ship_date", { ascending: true }),
      supabase
        .from("product_stocks")
        .select("*, products(name, variant_name, unit_per_cs)")
        .gt("total_pieces", 0)
        .order("expiry_date", { ascending: true }),
    ]);

    const stocksMap: Record<string, ShipmentProductStock[]> = {};
    ((allStockData ?? []) as ShipmentProductStock[]).forEach((s) => {
      if (!stocksMap[s.product_id]) stocksMap[s.product_id] = [];
      stocksMap[s.product_id].push(s);
    });
    setAllStocksByProductId(stocksMap);

    if (data) {
      const groups: Record<string, ShipmentOrderGroup> = {};
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      (data as ShipmentOrder[]).forEach((o) => {
        const plannedShipDate = o.planned_ship_date || o.desired_ship_date;

        const parts = o.id.split("-");
        const gId = o.customer_order_no
          ? `${o.customer_order_no}_${o.customer_id}_${o.planned_ship_date}`
          : parts.length > 3
            ? parts.slice(0, 3).join("-")
            : o.id;

        if (!groups[gId]) {
          const targetDate = parseLocalDate(plannedShipDate);
          groups[gId] = {
            groupId: gId,
            customerOrderNo: o.customer_order_no || "",
            plannedShipDate,
            desiredShipDate: o.desired_ship_date,
            customerName: o.customers?.name || "",
            items: [],
            isLate: !Number.isNaN(targetDate.getTime()) && targetDate < today,
          };
        }
        groups[gId].items.push(o);
      });
      setOrderGroups(Object.values(groups));
    }

    const { data: sData } = await supabase
      .from("shipments")
      .select(
        "*, orders(product_id, quantity, desired_ship_date, planned_ship_date, customer_order_no, customers(name), products(name, variant_name, unit_per_cs))",
      )
      .order("ship_date", { ascending: false })
      .limit(100);
    if (sData) setShipments(sData as ShipmentItem[]);
    } catch (error) {
      console.error("Shipments fetch error:", error);
      notify("出荷データの取得に失敗しました。通信状況を確認して再度お試しください。", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchOrders();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchOrders]);

  const availableShipDates = useMemo(() => {
    const dates = shipments.map((s) => s.ship_date.split("T")[0]);
    return Array.from(new Set(dates)).sort((a, b) => b.localeCompare(a));
  }, [shipments]);

  const effectiveFilterPrintDate = useMemo(() => {
    if (filterPrintDate) return filterPrintDate;
    return availableShipDates[0] || "";
  }, [availableShipDates, filterPrintDate]);

  const filteredShipments = useMemo(() => {
    if (!effectiveFilterPrintDate) return shipments;
    return shipments.filter((s) => s.ship_date.startsWith(effectiveFilterPrintDate));
  }, [shipments, effectiveFilterPrintDate]);

  const stockPcsByProductId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [productId, stocks] of Object.entries(allStocksByProductId)) {
      map[productId] = stocks.reduce((sum, s) => sum + (Number(s.total_pieces) || 0), 0);
    }
    return map;
  }, [allStocksByProductId]);

  const handleSelectGroup = async (group: ShipmentOrderGroup) => {
    setSelectedGroup(group);
    setShipInputs({});
    // 分納ミス防止のため初期状態はOFFにし、受注全数が入力されたら自動でONにする
    setIsOrderCompleted(false);
    setShipTime("13:00");
    setShipDate(group.plannedShipDate || getTodayString());

    const productIds = group.items.map((i) => i.product_id);
    const { data, error } = await supabase
      .from("product_stocks")
      .select("*, products(name, variant_name, unit_per_cs)")
      .in("product_id", productIds)
      .gt("total_pieces", 0)
      .order("expiry_date", { ascending: true });

    if (error) {
      console.error("在庫取得エラー:", error);
      notify("在庫の取得に失敗しました。", "error");
      return;
    }

    const gStocks: Record<string, ShipmentProductStock[]> = {};
    ((data ?? []) as ShipmentProductStock[]).forEach((s) => {
      if (!gStocks[s.product_id]) gStocks[s.product_id] = [];
      gStocks[s.product_id].push(s);
    });
    setGroupedStocks(gStocks);
  };

  const syncCompletionWithInputs = (
    nextInputs: Record<string, { cs: number | ""; p: number | "" }>,
  ) => {
    if (!selectedGroup) return;
    const status = evaluateAllocationCompleteness({
      orders: selectedGroup.items,
      groupedStocks,
      shipInputs: nextInputs,
    });
    setIsOrderCompleted(status.allFulfilled);
  };

  const handleInputChange = (stockId: string, field: "cs" | "p", value: string) => {
    const nextValue =
      value === "" ? "" : Math.max(0, Math.floor(Number(value) || 0));
    const nextInputs = {
      ...shipInputs,
      [stockId]: { ...shipInputs[stockId], [field]: nextValue },
    };
    setShipInputs(nextInputs);
    syncCompletionWithInputs(nextInputs);
  };

  const executeShipmentCommit = async () => {
    if (!selectedGroup || isProcessing) return;
    const hasInput = Object.values(shipInputs).some(
      (input) => (Number(input?.cs) || 0) > 0 || (Number(input?.p) || 0) > 0,
    );
    if (!hasInput) {
      notify("出荷する数量を入力してください。", "warning");
      return;
    }

    setIsProcessing(true);
    try {
      const lines: ShipmentLineInput[] = [];
      const completedOrderIds: string[] = [];
      const shipDateTimeStr = `${shipDate || getTodayString()}T${shipTime || "13:00"}:00`;

      for (const order of selectedGroup.items) {
        const stocksForProduct = groupedStocks[order.product_id] || [];
        const unitPerCs = order.products?.unit_per_cs || 24;
        let totalShippedForThisOrder = 0;

        for (const stock of stocksForProduct) {
          const input = shipInputs[stock.id];
          const inputCs = Number(input?.cs) || 0;
          const inputP = Number(input?.p) || 0;
          const shipTotalPcs = displayToPcs(inputCs, inputP, unitPerCs);

          if (shipTotalPcs > 0) {
            if (shipTotalPcs > stock.total_pieces) {
              notify(
                `Lot[${stock.lot_code}] の出荷数(${shipTotalPcs}個)が現在庫(${stock.total_pieces}個)を超えています！`,
                "error",
              );
              setIsProcessing(false);
              return;
            }
            lines.push({
              order_id: order.id,
              stock_id: stock.id,
              lot_code: stock.lot_code,
              product_id: stock.product_id,
              expiry_date: stock.expiry_date,
              current_total_pieces: stock.total_pieces,
              unit_per_cs: unitPerCs,
              qty_cs: inputCs,
              qty_piece: inputP,
            });
            totalShippedForThisOrder += shipTotalPcs;
          }
        }
        if (totalShippedForThisOrder > 0 || isOrderCompleted) {
          completedOrderIds.push(order.id);
        }
      }

      await processShipmentTx({
        shipDateTimeStr,
        customerName: selectedGroup.customerName,
        completeOrderIds: isOrderCompleted ? completedOrderIds : [],
        lines,
      });

      const confirmedDate = shipDate || getTodayString();
      const confirmedCustomer = selectedGroup.customerName;
      const confirmedOrderNo = selectedGroup.customerOrderNo;
      const confirmedOrderId = lines[0]?.order_id || selectedGroup.items[0]?.id || "";

      if (isOrderCompleted) {
        setSelectedGroup(null);
      } else {
        await handleSelectGroup(selectedGroup);
      }

      setLastConfirmed({
        customerName: confirmedCustomer,
        customerOrderNo: confirmedOrderNo,
        shipDate: confirmedDate,
        orderId: confirmedOrderId,
        lineCount: lines.length,
      });
      notify("出荷処理が完了し、在庫から正確に減算されました！", "success");
      await fetchOrders();
    } catch (err: unknown) {
      console.error(err);
      const message = err instanceof Error ? err.message : "不明なエラーです";
      notify("エラー: " + message, "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveShipment = () => {
    if (!selectedGroup || isProcessing) return;
    const completeness = evaluateAllocationCompleteness({
      orders: selectedGroup.items,
      groupedStocks,
      shipInputs,
    });
    if (!completeness.hasAnyInput) {
      notify("出荷する数量を入力してください。", "warning");
      return;
    }
    if (isOrderCompleted && completeness.isPartial) {
      setPartialConfirmOpen(true);
      return;
    }
    void executeShipmentCommit();
  };

  if (viewMode === "print") {
    return (
      <ShipmentPrintView
        filteredShipments={filteredShipments}
        availableShipDates={availableShipDates}
        filterPrintDate={effectiveFilterPrintDate}
        onChangeFilterPrintDate={setFilterPrintDate}
        onBack={() => setViewMode("list")}
      />
    );
  }

  return (
    <div className="bg-transparent">
      <div className="flex justify-between items-center mb-6">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-800">
            <Truck className="h-6 w-6 text-blue-600" /> 出荷管理 (引当・実績登録)
          </h1>
          {!canEdit && (
            <Badge
              variant="outline"
              className="bg-slate-100 text-slate-500 border-slate-300 px-3 py-1 shadow-sm hidden md:flex"
            >
              <Lock className="w-3 h-3 mr-1" /> 閲覧モード
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setPickingOpen(true)}
            disabled={orderGroups.length === 0}
            className="border-indigo-300 bg-white text-indigo-700 hover:bg-indigo-50 font-bold shadow-sm h-12 md:h-10"
          >
            <ClipboardList className="h-4 w-4 mr-2" /> まとめピッキング表
          </Button>
          <Link href="/shipments/sheet">
            <Button
              variant="outline"
              className="border-blue-300 bg-white text-blue-700 hover:bg-blue-50 font-bold shadow-sm h-12 md:h-10"
            >
              <QrCode className="h-4 w-4 mr-2" /> QRで出荷管理表を表示
            </Button>
          </Link>
          <Button
            onClick={() => setViewMode("print")}
            className="bg-slate-800 hover:bg-slate-900 text-white font-bold shadow-sm h-12 md:h-10"
          >
            <FileText className="h-4 w-4 mr-2" /> 出荷実績から管理票(PDF)を作成
          </Button>
        </div>
      </div>

      {/* 出荷確定直後のワンクリック印刷バナー (#3) */}
      {lastConfirmed && (
        <div className="mb-5 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
          <div className="flex items-start gap-2.5 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-950">
              <div className="font-black">
                {lastConfirmed.customerName} の出荷を確定しました（{lastConfirmed.lineCount}件のLot）
              </div>
              <div className="text-xs text-emerald-800 mt-0.5">
                出荷日: {parseLocalDate(lastConfirmed.shipDate).toLocaleDateString("ja-JP")}
                {lastConfirmed.customerOrderNo && ` ／ 注番: ${lastConfirmed.customerOrderNo}`}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setFilterPrintDate(lastConfirmed.shipDate);
                setViewMode("print");
              }}
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold h-9"
            >
              <Printer className="w-4 h-4 mr-1.5" /> 管理票(YO-29・QR)を印刷
            </Button>
            <Link
              href={buildShipmentSheetQrPayload({
                customerOrderNo: lastConfirmed.customerOrderNo,
                shipDate: lastConfirmed.shipDate,
                orderId: lastConfirmed.orderId,
              })}
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="border-emerald-400 bg-white text-emerald-800 hover:bg-emerald-100 font-bold h-9"
              >
                <QrCode className="w-4 h-4 mr-1.5" /> 管理表を表示
              </Button>
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setLastConfirmed(null)}
              className="h-8 w-8 text-emerald-700 hover:bg-emerald-100"
              aria-label="閉じる"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-6">
        <div className="w-full lg:w-[35%]">
          <h2 className="font-bold text-slate-700 mb-3 flex items-center gap-2">
            <span className="bg-blue-100 text-blue-800 rounded-full w-6 h-6 flex items-center justify-center text-xs">
              1
            </span>{" "}
            出荷予定の注文書を選択
          </h2>
          <div className="space-y-3 h-[calc(100vh-150px)] overflow-y-auto pr-2 pb-10">
            {orderGroups.map((group) => (
              <Card
                key={group.groupId}
                onClick={() => void handleSelectGroup(group)}
                className={`cursor-pointer transition-all border-2 ${
                  selectedGroup?.groupId === group.groupId
                    ? "border-blue-500 bg-blue-50 shadow-md transform scale-[1.02]"
                    : "border-slate-200 hover:border-blue-300"
                }`}
              >
                <CardHeader className="p-4 pb-2 bg-white rounded-t-lg border-b">
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex flex-col">
                      {group.customerOrderNo && (
                        <Badge
                          variant="outline"
                          className="w-fit text-[10px] bg-white text-blue-700 font-bold border-blue-200 py-0 mb-1"
                        >
                          <FileText className="w-3 h-3 mr-1" />
                          発注: {group.customerOrderNo}
                        </Badge>
                      )}
                      <CardTitle className="text-lg text-slate-800 leading-tight">
                        {group.customerName}
                      </CardTitle>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {(() => {
                          const readiness = evaluateOrderReadiness({
                            items: group.items,
                            stockByProductId: stockPcsByProductId,
                          });
                          if (readiness.status === "ready") {
                            return (
                              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px] font-bold py-0">
                                <CheckCircle2 className="w-3 h-3 mr-1" /> 出荷準備OK
                              </Badge>
                            );
                          }
                          if (readiness.status === "in_production") {
                            return (
                              <Badge className="bg-sky-100 text-sky-800 border-sky-200 text-[10px] font-bold py-0">
                                <Factory className="w-3 h-3 mr-1" /> 製造中・入荷待ち
                              </Badge>
                            );
                          }
                          return (
                            <Badge className="bg-red-100 text-red-800 border-red-200 text-[10px] font-bold py-0">
                              <AlertTriangle className="w-3 h-3 mr-1" /> 在庫不足（要製造）
                            </Badge>
                          );
                        })()}
                        {isCarriedOverFromPreviousMonth(group.plannedShipDate, getTodayString()) && (
                          <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[10px] font-bold py-0">
                            前月繰越
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Badge
                      className={`${
                        group.isLate ? "bg-red-500 text-white" : "bg-blue-100 text-blue-800"
                      } border-none shadow-sm text-xs shrink-0`}
                    >
                      出荷予定: {parseLocalDate(group.plannedShipDate).toLocaleDateString("ja-JP")}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-0 bg-slate-50 rounded-b-lg">
                  <div className="divide-y divide-slate-100">
                    {group.items.map((item) => {
                      const unitPerCs = item.products?.unit_per_cs || 24;
                      const { cs, p } = pcsToDisplay(item.quantity, unitPerCs);
                      return (
                        <div
                          key={item.id}
                          className="px-4 py-2.5 flex justify-between items-center text-sm bg-white"
                        >
                          <div className="font-bold text-slate-700 truncate mr-2">
                            {item.products?.name}{" "}
                            <span className="text-xs font-normal text-slate-500">
                              ({item.products?.variant_name})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-bold text-slate-500">受注数:</span>
                            <span className="font-black text-lg text-blue-600">
                              {cs} <span className="text-[10px] font-normal text-slate-500">c/s</span>
                              {p > 0 && (
                                <span className="text-slate-700 ml-1">
                                  {p} <span className="text-[10px] font-normal text-slate-500">p</span>
                                </span>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ))}
            {loading && orderGroups.length === 0 && (
              <div className="text-center py-12">
                <Loader2 className="animate-spin h-8 w-8 text-slate-400 mx-auto" />
              </div>
            )}
            {!loading && orderGroups.length === 0 && (
              <div className="text-center py-12 text-slate-500 border border-dashed rounded-lg bg-white">
                出荷待ちのデータはありません。
              </div>
            )}
          </div>
        </div>

        <div className="w-full lg:w-[65%] flex flex-col gap-4">
          <h2 className="font-bold text-slate-700 mb-1 flex items-center gap-2">
            <span className="bg-blue-100 text-blue-800 rounded-full w-6 h-6 flex items-center justify-center text-xs">
              2
            </span>{" "}
            出荷するLotと数量を入力
          </h2>
          <ShipmentAllocationPanel
            selectedGroup={selectedGroup}
            groupedStocks={groupedStocks}
            shipInputs={shipInputs}
            shipDate={shipDate}
            shipTime={shipTime}
            isOrderCompleted={isOrderCompleted}
            isProcessing={isProcessing}
            canEdit={canEdit}
            onChangeShipDate={setShipDate}
            onChangeShipTime={setShipTime}
            onChangeOrderCompleted={setIsOrderCompleted}
            onInputChange={handleInputChange}
            onApplyFefo={(proposed, summary) => {
              setShipInputs(proposed);
              syncCompletionWithInputs(proposed);
              notify(summary, summary.includes("不足") ? "warning" : "info");
            }}
            onSaveShipment={handleSaveShipment}
          />
        </div>
      </div>

      {/* まとめピッキング表ダイアログ (#5) */}
      <TotalPickingListDialog
        open={pickingOpen}
        onOpenChange={setPickingOpen}
        orderGroups={orderGroups}
        stocksByProductId={allStocksByProductId}
      />

      {/* 分納なのに完了チェックON時の確認ダイアログ (#2) */}
      <Dialog open={partialConfirmOpen} onOpenChange={setPartialConfirmOpen}>
        <DialogContent className="w-[95vw] max-w-md bg-white dark:bg-slate-900 rounded-xl p-5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-5 h-5" />
              受注数未満のまま完了にしますか？
            </DialogTitle>
          </DialogHeader>
          {selectedGroup && (() => {
            const comp = evaluateAllocationCompleteness({
              orders: selectedGroup.items,
              groupedStocks,
              shipInputs,
            });
            return (
              <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                <p>入力した出荷数が以下の品目で受注数に足りていません。</p>
                <ul className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3 py-2 space-y-1 text-xs font-bold text-amber-900 dark:text-amber-200">
                  {comp.shortageLines.map((line) => (
                    <li key={line.orderId} className="flex justify-between gap-2">
                      <span className="truncate">{line.productName}</span>
                      <span className="shrink-0 text-red-700 dark:text-red-400">
                        不足 {line.formattedShortage}
                      </span>
                    </li>
                  ))}
                </ul>
                {comp.totalShortagePcs > 0 && selectedGroup.items.length === 1 && (
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    不足計:{" "}
                    {formatCsAndP(
                      pcsToDisplay(
                        comp.totalShortagePcs,
                        selectedGroup.items[0]?.products?.unit_per_cs || 24,
                      ).cs,
                      pcsToDisplay(
                        comp.totalShortagePcs,
                        selectedGroup.items[0]?.products?.unit_per_cs || 24,
                      ).p,
                    )}
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  残り分を後日出荷（分納）する場合は「分納にする（チェックを外す）」を選んでください。リストに残ります。
                </p>
              </div>
            );
          })()}
          <DialogFooter className="mt-4 flex flex-col sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setIsOrderCompleted(false);
                setPartialConfirmOpen(false);
              }}
              className="flex-1 font-bold"
            >
              分納にする（チェックを外す）
            </Button>
            <Button
              type="button"
              onClick={() => {
                setPartialConfirmOpen(false);
                void executeShipmentCommit();
              }}
              className="flex-1 bg-amber-600 hover:bg-amber-700 text-white font-bold"
            >
              完了扱いで確定する
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
