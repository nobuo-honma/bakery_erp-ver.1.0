"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  CheckCircle,
  CheckCircle2,
  ClipboardList,
  Edit,
  Flag,
  Loader2,
  Lock,
  Play,
  Printer,
  QrCode,
  Trash2,
  Truck,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { pcsToDisplay, type MaterialVarianceRow } from "@/lib/bom-calculator";
import { parseLocalDate } from "@/lib/date-utils";
import { ProductTagPrintDialog } from "@/components/production/ProductTagPrintDialog";
import {
  buildWeighingSheet,
  calculateYieldMetrics,
  type WeighingSheetRow,
} from "@/lib/bakery-domain";
import type {
  ProductionEvent,
  ProductionOrder,
  ProductionPlan,
} from "@/components/production/types";

export function ProductionDialogs({
  canEdit,
  isProcessing,
  eventModalOpen,
  setEventModalOpen,
  editingEvent,
  eventDate,
  setEventDate,
  eventTitle,
  setEventTitle,
  eventNotes,
  setEventNotes,
  onSaveEvent,
  onDeleteEvent,
  editingPlan,
  setEditingPlan,
  editDate,
  setEditDate,
  editKg,
  setEditKg,
  editLot,
  setEditLot,
  editNotes,
  setEditNotes,
  onUpdatePlan,
  onUpdateCompletedLot: _onUpdateCompletedLot,
  onDeletePlan,
  onStartProduction,
  onOpenCompletionModal,
  completionModalOpen,
  setCompletionModalOpen,
  actualCs,
  setActualCs,
  actualPiece,
  setActualPiece,
  onCompleteProduction,
  materialVarianceRows,
  materialBomLoading,
  materialBomError,
  autoAdjustMaterials,
  setAutoAdjustMaterials,
  materialActualOverrides,
  onChangeMaterialActual,
  onResetMaterialOverrides,
  ordersModalOpen,
  setOrdersModalOpen,
  ordersModalDate,
  calendarOrders,
}: {
  canEdit: boolean;
  isProcessing: boolean;
  eventModalOpen: boolean;
  setEventModalOpen: (open: boolean) => void;
  editingEvent: ProductionEvent | null;
  eventDate: string;
  setEventDate: (val: string) => void;
  eventTitle: string;
  setEventTitle: (val: string) => void;
  eventNotes: string;
  setEventNotes: (val: string) => void;
  onSaveEvent: () => void;
  onDeleteEvent: () => void;
  editingPlan: ProductionPlan | null;
  setEditingPlan: (plan: ProductionPlan | null) => void;
  editDate: string;
  setEditDate: (val: string) => void;
  editKg: number | "";
  setEditKg: (val: number | "") => void;
  editLot: string;
  setEditLot: (val: string) => void;
  editNotes: string;
  setEditNotes: (val: string) => void;
  onUpdatePlan: () => void;
  onUpdateCompletedLot: () => void;
  onDeletePlan: () => void;
  onStartProduction: () => void;
  onOpenCompletionModal: (e: React.MouseEvent) => void;
  completionModalOpen: boolean;
  setCompletionModalOpen: (open: boolean) => void;
  actualCs: number | "";
  setActualCs: (val: number | "") => void;
  actualPiece: number | "";
  setActualPiece: (val: number | "") => void;
  onCompleteProduction: () => void;
  materialVarianceRows: MaterialVarianceRow[];
  materialBomLoading: boolean;
  materialBomError: string;
  autoAdjustMaterials: boolean;
  setAutoAdjustMaterials: (val: boolean) => void;
  materialActualOverrides: Record<string, string>;
  onChangeMaterialActual: (itemId: string, val: string) => void;
  onResetMaterialOverrides: () => void;
  ordersModalOpen: boolean;
  setOrdersModalOpen: (open: boolean) => void;
  ordersModalDate: string;
  calendarOrders: ProductionOrder[];
}) {
  const [weighingOpen, setWeighingOpen] = useState(false);
  const [weighingLoading, setWeighingLoading] = useState(false);
  const [weighingRows, setWeighingRows] = useState<WeighingSheetRow[]>([]);
  const [weighingError, setWeighingError] = useState("");
  const [tagPrintOpen, setTagPrintOpen] = useState(false);

  const handleOpenWeighingSheet = async () => {
    if (!editingPlan) return;
    setWeighingOpen(true);
    setWeighingLoading(true);
    setWeighingError("");
    try {
      const { data, error } = await supabase
        .from("bom")
        .select("item_id, usage_rate, basis_type, items(name, item_type, unit, unit_size)")
        .eq("product_id", editingPlan.product_id);
      if (error) throw error;

      const normalized = (data ?? []).map((row) => {
        const itemObj = Array.isArray(row.items) ? row.items[0] : row.items;
        return {
          item_id: row.item_id as string,
          usage_rate: Number(row.usage_rate) || 0,
          basis_type: String(row.basis_type ?? ""),
          item: itemObj
            ? {
                name: String(itemObj.name ?? ""),
                item_type: (itemObj.item_type === "material" ? "material" : "raw_material") as
                  | "raw_material"
                  | "material",
                unit: String(itemObj.unit ?? ""),
                unit_size: Number(itemObj.unit_size) || 1,
              }
            : null,
        };
      });

      const effectiveKg = editKg === "" ? editingPlan.production_kg : Number(editKg) || 0;
      setWeighingRows(
        buildWeighingSheet({
          productionKg: effectiveKg,
          plannedCs: editingPlan.planned_cs,
          boms: normalized,
        }),
      );
    } catch (err) {
      console.error("Weighing sheet fetch error:", err);
      setWeighingRows([]);
      setWeighingError("BOMデータの取得に失敗しました。ログイン状態と権限をご確認ください。");
    } finally {
      setWeighingLoading(false);
    }
  };

  return (
    <div className="print:hidden">
      <Dialog open={eventModalOpen} onOpenChange={setEventModalOpen}>
        <DialogContent className="w-[95vw] max-w-sm bg-white p-4 md:p-6 rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-800">
              <Flag className="w-5 h-5 text-slate-600" />{" "}
              {editingEvent ? "イベントの編集" : "新規イベントの登録"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">日付</label>
              <Input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="h-10 md:h-9"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">
                イベント名・内容 (必須)
              </label>
              <Input
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="例: 月末棚卸、大掃除..."
                className="h-10 md:h-9 font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">備考 (任意)</label>
              <textarea
                value={eventNotes}
                onChange={(e) => setEventNotes(e.target.value)}
                placeholder="詳細なメモ..."
                className="w-full p-3 md:p-2 border border-slate-200 rounded-md text-sm resize-none h-24 md:h-20 bg-slate-50"
              />
            </div>
          </div>
          <DialogFooter className="mt-6 border-t pt-4 flex flex-col sm:flex-row gap-2 sm:justify-between">
            {editingEvent ? (
              <Button
                onClick={onDeleteEvent}
                disabled={isProcessing}
                variant="outline"
                className="w-full sm:w-auto border-red-200 text-red-600 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4 mr-2" />
                削除
              </Button>
            ) : (
              <div className="hidden sm:block" />
            )}
            <div className="flex gap-2 w-full sm:w-auto mt-2 sm:mt-0">
              <Button
                variant="ghost"
                onClick={() => setEventModalOpen(false)}
                className="flex-1 sm:flex-none"
              >
                キャンセル
              </Button>
              <Button
                onClick={onSaveEvent}
                disabled={isProcessing || !eventTitle}
                className="flex-1 sm:flex-none bg-slate-800 hover:bg-slate-900 text-white font-bold h-10 md:h-9"
              >
                {isProcessing && <Loader2 className="animate-spin h-4 w-4 mr-2" />}保存
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingPlan} onOpenChange={(open) => !open && setEditingPlan(null)}>
        <DialogContent className="w-[95vw] max-w-md bg-white p-4 md:p-6 rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex justify-between items-center">
              <span>計画詳細 / ステータス更新</span>
            </DialogTitle>
          </DialogHeader>
          {editingPlan && (
            <div className="space-y-4 mt-2">
              <div className="bg-slate-50 p-3 rounded-lg border text-sm">
                <div className="flex items-center gap-2 mb-2">
                  <div className="text-slate-500 text-xs font-bold shrink-0">Lot番号:</div>
                  <Input
                    value={editLot}
                    onChange={(e) => setEditLot(e.target.value)}
                    disabled={editingPlan.status !== "planned" || !canEdit}
                    className="h-8 font-black text-blue-800 bg-white border-blue-200"
                  />
                </div>
                <div className="font-bold text-lg text-blue-900 leading-tight">
                  {editingPlan.products?.name}
                </div>
                <div className="text-slate-600 mt-1">{editingPlan.products?.variant_name}</div>
                {editingPlan.order_id && (
                  <div className="text-xs text-purple-700 mt-2">
                    紐付け受注: {editingPlan.production_plan_orders?.length || 1}件
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">
                    製造予定日
                  </label>
                  <Input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    disabled={editingPlan.status !== "planned" || !canEdit}
                    className="h-10 md:h-9"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">
                    製造量 (kg)
                  </label>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={editKg}
                    onChange={(e) =>
                      setEditKg(
                        e.target.value === "" ? "" : Math.max(0, Number(e.target.value)),
                      )
                    }
                    disabled={editingPlan.status !== "planned" || !canEdit}
                    className="h-10 md:h-9 text-right font-bold text-lg"
                  />
                </div>
              </div>
              <div className="text-xs text-right text-slate-500">
                予定ケース数:{" "}
                <span className="font-bold">
                  {Math.floor(
                    (editingPlan.planned_units ||
                      editingPlan.planned_cs * (editingPlan.products?.unit_per_cs || 24)) /
                      (editingPlan.products?.unit_per_cs || 24),
                  )}{" "}
                  c/s
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">備考</label>
                <Input
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  disabled={editingPlan.status !== "planned" || !canEdit}
                  className="h-10 md:h-9"
                  placeholder="備考を入力..."
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleOpenWeighingSheet()}
                  className="w-full border-indigo-200 bg-indigo-50/50 text-indigo-800 hover:bg-indigo-100 font-bold h-10 text-xs"
                >
                  <ClipboardList className="h-4 w-4 mr-1.5" />
                  仕込み計量シート
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setTagPrintOpen(true)}
                  disabled={!editingPlan.lot_code}
                  className="w-full border-blue-200 bg-blue-50/50 text-blue-800 hover:bg-blue-100 font-bold h-10 text-xs"
                >
                  <QrCode className="h-4 w-4 mr-1.5" />
                  現品票・パレット札 (QR)
                </Button>
              </div>

              {canEdit && (
                <div className="pt-4 border-t flex flex-col gap-3">
                  <div className="flex gap-2">
                    {editingPlan.status === "planned" && (
                      <>
                        <Button
                          onClick={onUpdatePlan}
                          disabled={isProcessing}
                          className="flex-1 bg-slate-800 hover:bg-slate-900 text-white h-10 md:h-9"
                        >
                          <Edit className="h-4 w-4 mr-2" /> 内容更新
                        </Button>
                        <Button
                          onClick={onDeletePlan}
                          disabled={isProcessing}
                          variant="outline"
                          className="border-red-200 text-red-600 hover:bg-red-50 h-10 md:h-9"
                        >
                          <Trash2 className="h-4 w-4 mr-2" /> 通常取消
                        </Button>
                      </>
                    )}
                    {editingPlan.status !== "planned" && (
                      <div className="w-full rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 leading-relaxed space-y-1">
                        <div className="font-bold">
                          確定・進行中データの保護（特別取消は保留中）
                        </div>
                        <p>
                          製造中・完了済み計画およびLot番号の直接削除・上書きは禁止されています。使用済み原材料の自動返却や製品在庫の自動減算は行いません。
                        </p>
                        <p className="text-[11px] text-amber-800">
                          ※特別取消・緊急解除（初期1時間／延長1回最大2時間・毎回再認証と理由必須・最低5年保存）はDB側の再認証・影響プレビューdigest・期限・一回性検証が未確認のため実装保留中です。
                        </p>
                      </div>
                    )}
                  </div>

                  {editingPlan.status === "planned" && (
                    <Button
                      onClick={onStartProduction}
                      disabled={isProcessing}
                      className="w-full bg-amber-500 hover:bg-amber-600 text-white font-bold h-12 shadow-sm text-base"
                    >
                      <Play className="h-5 w-5 mr-2" />
                      製造を開始する (在庫減算)
                    </Button>
                  )}

                  {editingPlan.status === "in_progress" && (
                    <Button
                      onClick={onOpenCompletionModal}
                      disabled={isProcessing}
                      className="w-full bg-green-600 hover:bg-green-700 text-white font-bold h-12 shadow-sm text-base"
                    >
                      <CheckCircle className="h-5 w-5 mr-2" />
                      製造を完了し、実績数を入力
                    </Button>
                  )}
                </div>
              )}
              {editingPlan.status === "completed" && (
                <div className="text-center text-sm font-bold text-green-700 bg-green-50 py-3 px-3 rounded-md border border-green-200 space-y-1">
                  <div>この計画は完了し、在庫へ反映済みです。</div>
                  <div className="text-xs font-normal text-green-800">
                    計画数: {editingPlan.planned_cs} c/s ／ 実績数: {editingPlan.actual_cs ?? "-"} c/s{" "}
                    {editingPlan.actual_piece ? `+ ${editingPlan.actual_piece} p` : ""}
                  </div>
                </div>
              )}
              {!canEdit && editingPlan.status !== "completed" && (
                <div className="text-center text-sm font-bold text-slate-500 bg-slate-50 py-3 rounded-md">
                  <Lock className="w-4 h-4 inline mr-1" />
                  閲覧モードのため処理はできません
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={completionModalOpen} onOpenChange={setCompletionModalOpen}>
        <DialogContent className="w-[95vw] max-w-xl max-h-[90vh] overflow-y-auto bg-white p-5 md:p-6 rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-green-700">
              <CheckCircle2 className="w-5 h-5" /> 製造完了と実績の登録
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 mt-2">
            <div className="bg-slate-50 p-3 rounded-lg text-center border">
              <div className="text-xs text-slate-500 mb-1">予定ケース数</div>
              <div className="text-2xl font-black text-slate-400 line-through tabular-nums">
                {Math.floor(
                  (editingPlan?.planned_units ||
                    (editingPlan?.planned_cs ?? 0) *
                      (editingPlan?.products?.unit_per_cs || 24)) /
                    (editingPlan?.products?.unit_per_cs || 24),
                )}
                <span className="text-sm font-normal ml-1">c/s</span>
              </div>
              {editingPlan &&
                editingPlan.planned_units > 0 &&
                Math.floor(
                  editingPlan.planned_units / (editingPlan.products?.unit_per_cs || 24),
                ) !== editingPlan.planned_cs && (
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    （資材引落基準: {editingPlan.planned_cs} c/s）
                  </div>
                )}
            </div>

            <div className="text-center">
              <label className="block text-sm font-bold text-blue-800 mb-2">
                実際の完成数を入力してください
              </label>
              <div className="flex items-center justify-center gap-2">
                <Input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  autoFocus
                  value={actualCs}
                  onChange={(e) =>
                    setActualCs(
                      e.target.value === "" ? "" : Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    )
                  }
                  className="w-24 h-14 text-3xl font-black text-right border-blue-400 focus-visible:ring-blue-500 shadow-sm tabular-nums"
                />
                <span className="font-bold text-slate-500">c/s</span>
                <Input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max={
                    editingPlan?.products?.unit_per_cs
                      ? editingPlan.products.unit_per_cs / 2 - 1
                      : 11
                  }
                  value={actualPiece}
                  onChange={(e) =>
                    setActualPiece(
                      e.target.value === "" ? "" : Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    )
                  }
                  className="w-16 h-14 text-2xl font-bold text-right border-blue-400 focus-visible:ring-blue-500 shadow-sm ml-2 tabular-nums"
                />
                <span className="font-bold text-slate-500">p</span>
              </div>
            </div>

            {actualCs !== "" && editingPlan && (() => {
              const unitPerCs = editingPlan.products?.unit_per_cs || 24;
              const plannedPcs = editingPlan.planned_units || editingPlan.planned_cs * unitPerCs;
              const actualPcs = Number(actualCs) * unitPerCs + Number(actualPiece || 0) * 2;
              const metrics = calculateYieldMetrics({ plannedPcs, actualPcs });
              const statusClass =
                metrics.status === "good"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : metrics.status === "warning"
                    ? "bg-amber-50 border-amber-200 text-amber-800"
                    : "bg-red-50 border-red-200 text-red-800";
              return (
                <div className={`rounded-lg border p-3 text-center space-y-1 ${statusClass}`}>
                  <div className="text-sm font-black tabular-nums">
                    歩留まり率: {metrics.yieldPercent.toFixed(1)}%
                  </div>
                  <div className="text-xs font-bold tabular-nums">
                    予定との誤差: {metrics.variancePcs > 0 ? "+" : ""}
                    {Math.floor(metrics.variancePcs / 2)} パック（{metrics.variancePcs > 0 ? "+" : ""}
                    {metrics.variancePcs} 個）
                  </div>
                </div>
              );
            })()}

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={
                      autoAdjustMaterials &&
                      !materialBomError &&
                      materialVarianceRows.length > 0
                    }
                    disabled={
                      materialBomLoading ||
                      Boolean(materialBomError) ||
                      materialVarianceRows.length === 0
                    }
                    onChange={(e) => setAutoAdjustMaterials(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 accent-green-600"
                  />
                  完了時に資材在庫の差分を自動調整する
                </label>
                {Object.keys(materialActualOverrides).length > 0 && (
                  <button
                    type="button"
                    onClick={onResetMaterialOverrides}
                    className="text-[11px] font-bold text-blue-700 hover:underline"
                  >
                    自動計算に戻す
                  </button>
                )}
              </div>

              {materialBomLoading ? (
                <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  資材BOMを読み込み中...
                </div>
              ) : materialBomError ? (
                <div className="rounded border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                  {materialBomError}
                </div>
              ) : materialVarianceRows.length === 0 ? (
                <div className="text-xs text-slate-500 py-1">
                  ケース基準の資材BOMが登録されていないため、自動調整対象はありません。
                </div>
              ) : (
                <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="p-2 text-left font-bold">資材名</th>
                        <th className="p-2 text-right font-bold whitespace-nowrap">計画引落</th>
                        <th className="p-2 text-right font-bold whitespace-nowrap">
                          実績消費（破損含む）
                        </th>
                        <th className="p-2 text-right font-bold whitespace-nowrap">在庫調整</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {materialVarianceRows.map((row) => {
                        const inputVal =
                          materialActualOverrides[row.itemId] ?? String(row.actualQty);
                        const deltaText =
                          row.deltaQty === 0
                            ? "±0"
                            : row.deltaQty < 0
                              ? `+${Math.abs(row.deltaQty)} 戻し`
                              : `-${row.deltaQty} 追加`;
                        const deltaClass =
                          row.deltaQty === 0
                            ? "text-slate-400"
                            : row.deltaQty < 0
                              ? "text-emerald-700 font-bold"
                              : "text-amber-700 font-bold";

                        return (
                          <tr
                            key={row.itemId}
                            className={!autoAdjustMaterials ? "opacity-50" : undefined}
                          >
                            <td className="p-2 font-bold text-slate-800">
                              <div>{row.itemName}</div>
                              <div className="text-[10px] font-normal text-slate-400 tabular-nums">
                                1c/sあたり {row.usageRate} {row.unit}
                              </div>
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {row.plannedQty} {row.unit}
                            </td>
                            <td className="p-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1">
                                <Input
                                  type="number"
                                  min="0"
                                  step={row.itemType === "material" ? "1" : "any"}
                                  value={inputVal}
                                  disabled={!autoAdjustMaterials || isProcessing}
                                  onChange={(e) =>
                                    onChangeMaterialActual(row.itemId, e.target.value)
                                  }
                                  className="w-20 h-8 text-right font-mono text-xs tabular-nums bg-white"
                                />
                                <span className="text-[11px] text-slate-500 min-w-[1.5rem] text-left">
                                  {row.unit}
                                </span>
                              </div>
                            </td>
                            <td
                              className={`p-2 text-right font-mono tabular-nums whitespace-nowrap ${deltaClass}`}
                            >
                              {deltaText}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed">
                ※原材料（仕込量 kg 基準）は製造開始時に確定消費済みのため自動調整しません。破損・ロス等で実際の資材消費が変わった場合は「実績消費」欄を修正できます。
              </p>
            </div>
          </div>

          <DialogFooter className="mt-5 border-t pt-4 flex gap-2">
            <Button
              variant="outline"
              onClick={() => setCompletionModalOpen(false)}
              className="flex-1"
            >
              戻る
            </Button>
            <Button
              onClick={onCompleteProduction}
              disabled={isProcessing || actualCs === ""}
              className="flex-1 bg-green-600 hover:bg-green-700 text-white font-bold"
            >
              {isProcessing ? (
                <Loader2 className="animate-spin h-4 w-4 mr-2" />
              ) : (
                <CheckCircle2 className="h-4 w-4 mr-2" />
              )}{" "}
              {autoAdjustMaterials &&
              materialVarianceRows.some((row) => row.deltaQty !== 0)
                ? "完了して在庫・資材を反映"
                : "完了して在庫に加算"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={ordersModalOpen} onOpenChange={setOrdersModalOpen}>
        <DialogContent className="w-[95vw] max-w-md bg-white p-4 md:p-6 rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-purple-800">
              <Truck className="w-5 h-5" /> 出荷予定 (
              {ordersModalDate
                ? parseLocalDate(ordersModalDate).toLocaleDateString("ja-JP")
                : ""}
              )
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-2 max-h-[60vh] overflow-y-auto pr-2">
            {calendarOrders
              .filter((o) => o.planned_ship_date === ordersModalDate)
              .map((ord) => {
                const isShipped = ord.status === "shipped";
                const unitPerCs = ord.products?.unit_per_cs || 24;
                const { cs: displayCs, p: displayP } = pcsToDisplay(ord.quantity, unitPerCs);

                return (
                  <div
                    key={ord.id}
                    className={`p-4 rounded-lg border ${
                      isShipped
                        ? "bg-slate-50 border-slate-200 opacity-70"
                        : "bg-purple-50 border-purple-200"
                    }`}
                  >
                    <div className="flex justify-between items-start mb-2">
                      <div
                        className={`font-bold text-base ${
                          isShipped ? "text-slate-500 line-through" : "text-slate-800"
                        }`}
                      >
                        {ord.customers?.name}
                      </div>
                      {isShipped ? (
                        <Badge className="bg-slate-200 text-slate-600 border-none shadow-none text-xs">
                          出荷済
                        </Badge>
                      ) : (
                        <Badge className="bg-purple-500 text-white border-none shadow-sm text-xs">
                          出荷予定
                        </Badge>
                      )}
                    </div>
                    <div className="flex justify-between items-end border-t border-purple-200/50 pt-2">
                      <div>
                        <div className="text-slate-700 font-bold">{ord.products?.name}</div>
                        <div className="text-xs text-slate-500">
                          {ord.products?.variant_name}
                        </div>
                        {ord.customer_order_no && (
                          <div className="text-[10px] text-slate-400 mt-1">
                            発注: {ord.customer_order_no}
                          </div>
                        )}
                      </div>
                      <div className="font-black text-purple-800 text-2xl">
                        {displayCs}{" "}
                        <span className="font-normal text-sm text-slate-500">c/s</span>
                        {displayP > 0 && (
                          <span className="text-lg ml-1">
                            {displayP}{" "}
                            <span className="text-xs font-normal text-slate-500">p</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            {calendarOrders.filter((o) => o.planned_ship_date === ordersModalDate).length === 0 && (
              <div className="text-center py-8 text-slate-400 font-bold bg-slate-50 rounded-lg">
                この日の出荷予定はありません
              </div>
            )}
          </div>
          <DialogFooter className="mt-4 border-t pt-4">
            <Button
              variant="outline"
              onClick={() => setOrdersModalOpen(false)}
              className="w-full font-bold h-10 md:h-9"
            >
              閉じる
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={weighingOpen} onOpenChange={setWeighingOpen}>
        <DialogContent className="w-[96vw] max-w-2xl bg-white p-5 rounded-xl print:max-w-none print:shadow-none">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2 text-slate-800 pr-6">
              <span className="flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-indigo-600" />
                仕込み計量シート（BOM展開）
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => window.print()}
                className="print:hidden h-8 text-xs font-bold"
              >
                <Printer className="w-3.5 h-3.5 mr-1.5" /> 印刷
              </Button>
            </DialogTitle>
          </DialogHeader>
          {editingPlan && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border bg-slate-50 p-3 text-xs">
                <div>
                  <div className="text-slate-500 font-bold">製品</div>
                  <div className="font-bold text-slate-800">{editingPlan.products?.name}</div>
                </div>
                <div>
                  <div className="text-slate-500 font-bold">Lot番号</div>
                  <div className="font-mono font-bold text-blue-700">{editLot || editingPlan.lot_code || "-"}</div>
                </div>
                <div>
                  <div className="text-slate-500 font-bold">製造予定日</div>
                  <div className="font-bold text-slate-800">{editDate || editingPlan.production_date}</div>
                </div>
                <div>
                  <div className="text-slate-500 font-bold">仕込量 / 予定</div>
                  <div className="font-bold text-slate-800">
                    {editKg === "" ? editingPlan.production_kg : editKg} kg / {editingPlan.planned_cs} c/s
                  </div>
                </div>
              </div>

              {weighingLoading ? (
                <div className="py-10 text-center text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
                  計量表を計算中...
                </div>
              ) : weighingError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs font-bold text-red-700">
                  {weighingError}
                </div>
              ) : weighingRows.length === 0 ? (
                <div className="rounded-lg border bg-slate-50 p-6 text-center text-xs text-slate-500 font-bold">
                  この製品のBOMレシピが登録されていません。
                </div>
              ) : (
                <div className="max-h-[52vh] overflow-y-auto border rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0">
                      <tr>
                        <th className="p-2 text-left font-bold">区分</th>
                        <th className="p-2 text-left font-bold">品目名</th>
                        <th className="p-2 text-right font-bold">必要量</th>
                        <th className="p-2 text-right font-bold">換算目安</th>
                        <th className="p-2 text-center font-bold w-20">計量確認</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {weighingRows.map((row) => (
                        <tr key={row.itemId}>
                          <td className="p-2">
                            <Badge variant="outline" className="text-[10px] py-0">
                              {row.itemType === "raw_material" ? "原料" : "資材"}
                            </Badge>
                          </td>
                          <td className="p-2 font-bold text-slate-800">
                            <div>{row.itemName}</div>
                            <div className="text-[10px] font-normal text-slate-400">
                              {row.basisLabel} × {row.usageRate}
                            </div>
                          </td>
                          <td className="p-2 text-right font-mono font-black text-slate-900">
                            {row.requiredQty} {row.unit}
                          </td>
                          <td className="p-2 text-right font-mono text-slate-500">
                            {row.estimatedPacks} 口 ({row.unitSize}{row.unit}/口)
                          </td>
                          <td className="p-2 text-center">
                            <span className="inline-block w-4 h-4 border-2 border-slate-400 rounded-sm" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="print:hidden mt-3">
            <Button variant="outline" onClick={() => setWeighingOpen(false)} className="font-bold">
              閉じる
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ProductTagPrintDialog
        open={tagPrintOpen}
        onOpenChange={setTagPrintOpen}
        plan={editingPlan}
      />
    </div>
  );
}

