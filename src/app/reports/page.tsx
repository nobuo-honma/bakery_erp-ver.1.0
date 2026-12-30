"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertTriangle,
  BarChart3,
  Download,
  Loader2,
  Lock,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { getMonthRange, getTodayString } from "@/lib/date-utils";
import {
  calculateMonthlyProductionReport,
  type ReportAdjustmentRow,
  type ReportBomRow,
  type ReportItemRow,
  type ReportPlanRow,
} from "@/lib/erp-extensions";

function formatYen(amount: number): string {
  return `¥${Math.round(amount).toLocaleString("ja-JP")}`;
}

export default function MonthlyReportsPage() {
  const { canEdit } = useAuth();
  const [selectedMonth, setSelectedMonth] = useState(() => getTodayString().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [plans, setPlans] = useState<ReportPlanRow[]>([]);
  const [boms, setBoms] = useState<ReportBomRow[]>([]);
  const [items, setItems] = useState<ReportItemRow[]>([]);
  const [adjustments, setAdjustments] = useState<ReportAdjustmentRow[]>([]);

  const fetchReportData = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    if (!isSupabaseConfigured) {
      setPlans([]);
      setBoms([]);
      setItems([]);
      setAdjustments([]);
      setLoading(false);
      return;
    }

    const [y, m] = selectedMonth.split("-").map(Number);
    const range = getMonthRange(new Date(y, (m || 1) - 1, 1));
    const startIso = `${range.startDate}T00:00:00`;
    const endIso = `${range.endDate}T23:59:59`;

    try {
      const [plansRes, bomsRes, itemsRes, adjRes] = await Promise.all([
        supabase
          .from("production_plans")
          .select(
            "id, product_id, lot_code, production_date, production_kg, planned_cs, planned_units, actual_cs, actual_piece, status, products(name, variant_name, unit_per_cs)",
          )
          .eq("status", "completed")
          .gte("production_date", range.startDate)
          .lte("production_date", range.endDate)
          .order("production_date", { ascending: false }),
        supabase.from("bom").select("product_id, item_id, usage_rate, basis_type"),
        supabase.from("items").select("id, name, item_type, unit, unit_price"),
        supabase
          .from("inventory_adjustments")
          .select("item_id, before_qty, after_qty, reason, created_at")
          .like("reason", "%製造実績差分の資材調整%")
          .gte("created_at", startIso)
          .lte("created_at", endIso)
          .limit(500),
      ]);

      const err = plansRes.error || bomsRes.error || itemsRes.error || adjRes.error;
      if (err) {
        setErrorMsg(`レポートデータの取得に失敗しました: ${err.message}`);
      }
      setPlans(
        ((plansRes.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
          id: String(row.id ?? ""),
          product_id: String(row.product_id ?? ""),
          lot_code: String(row.lot_code ?? ""),
          production_date: String(row.production_date ?? ""),
          production_kg: Number(row.production_kg) || 0,
          planned_cs: Number(row.planned_cs) || 0,
          planned_units: row.planned_units === null ? null : Number(row.planned_units),
          actual_cs: row.actual_cs === null ? null : Number(row.actual_cs),
          actual_piece: row.actual_piece === null ? null : Number(row.actual_piece),
          status: String(row.status ?? ""),
          products: (Array.isArray(row.products) ? row.products[0] : row.products) as
            | ReportPlanRow["products"]
            | null,
        })),
      );
      setBoms((bomsRes.data ?? []) as ReportBomRow[]);
      setItems((itemsRes.data ?? []) as ReportItemRow[]);
      setAdjustments((adjRes.data ?? []) as ReportAdjustmentRow[]);
    } catch (err) {
      console.error("Report fetch error:", err);
      setErrorMsg("データの取得中にエラーが発生しました。通信状況をご確認ください。");
    } finally {
      setLoading(false);
    }
  }, [selectedMonth]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchReportData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchReportData]);

  const report = useMemo(
    () => calculateMonthlyProductionReport({ plans, boms, items, adjustments }),
    [plans, boms, items, adjustments],
  );

  const handleExportCsv = () => {
    if (report.byLot.length === 0) return;
    const header = [
      "製造日",
      "Lot番号",
      "製品名",
      "計画数(個)",
      "実績数(個)",
      "実績換算(c/s)",
      "歩留まり率(%)",
      "推定原価合計(円)",
      "原価目安/c/s(円)",
      "資材追加ロス目安(円)",
      "資材未使用戻し目安(円)",
    ];
    const rows = report.byLot.map((row) => [
      row.productionDate,
      row.lotCode,
      `"${row.productName.replaceAll('"', '""')}"`,
      row.plannedPcs,
      row.actualPcs,
      row.actualEquivalentCs,
      row.yieldPercent,
      row.estimatedCost,
      row.costPerCs,
      row.materialLossCost,
      row.materialReturnCost,
    ]);
    const csv = "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bakery-monthly-report-${selectedMonth}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-800">
            <BarChart3 className="h-6 w-6 text-blue-600" />
            月次レポート（原価・歩留まり・資材ロス）
          </h1>
          {!canEdit && (
            <Badge
              variant="outline"
              className="bg-slate-100 text-slate-500 border-slate-300 px-3 py-1 hidden md:flex"
            >
              <Lock className="w-3 h-3 mr-1" /> 閲覧モード
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="month"
            value={selectedMonth}
            onChange={(e) => {
              if (e.target.value) setSelectedMonth(e.target.value);
            }}
            className="w-40 h-10 bg-white font-bold"
            aria-label="対象年月"
          />
          <Button
            variant="outline"
            onClick={() => void fetchReportData()}
            disabled={loading}
            className="h-10 font-bold"
          >
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            再集計
          </Button>
          <Button
            onClick={handleExportCsv}
            disabled={report.byLot.length === 0}
            className="h-10 bg-slate-800 hover:bg-slate-900 text-white font-bold"
          >
            <Download className="w-4 h-4 mr-1.5" />
            CSV出力
          </Button>
        </div>
      </div>

      {!isSupabaseConfigured && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Supabase 未接続のため集計データを表示できません。環境変数の設定後に再度ご確認ください。
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 font-bold">
          {errorMsg}
        </div>
      )}

      {report.missingPriceItemCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            単価（<code className="font-mono">unit_price</code>）が 0円 または未設定の品目が{" "}
            <strong className="tabular-nums">{report.missingPriceItemCount}件</strong>{" "}
            あります。正確な原価目安を算出するにはマスタ管理画面で単価を設定してください。
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-500">
              完了製造ロット / 実績ケース
            </CardTitle>
          </CardHeader>
          <CardContent className="tabular-nums">
            <div className="text-2xl font-black text-slate-900">
              {report.planCount} <span className="text-sm font-bold text-slate-500">件</span>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              計 {report.totalActualCs.toLocaleString("ja-JP")} c/s（
              {report.totalActualPcs.toLocaleString("ja-JP")} 個）
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-500">平均歩留まり率</CardTitle>
          </CardHeader>
          <CardContent className="tabular-nums">
            <div
              className={`text-2xl font-black ${
                report.planCount === 0
                  ? "text-slate-400"
                  : report.avgYieldPercent >= 95
                    ? "text-emerald-700"
                    : report.avgYieldPercent >= 88
                      ? "text-amber-700"
                      : "text-red-700"
              }`}
            >
              {report.planCount === 0 ? "-" : `${report.avgYieldPercent.toFixed(1)}%`}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              計画 {report.totalPlannedPcs.toLocaleString("ja-JP")} 個 対比
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-500">
              推定製造原価合計（BOM基準）
            </CardTitle>
          </CardHeader>
          <CardContent className="tabular-nums">
            <div className="text-2xl font-black text-blue-800">
              {formatYen(report.totalEstimatedCost)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              原料 {formatYen(report.totalRawMaterialCost)} / 資材{" "}
              {formatYen(report.totalPackagingCost)}
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-bold text-slate-500">
              資材ロス（追加消費・破損分目安）
            </CardTitle>
          </CardHeader>
          <CardContent className="tabular-nums">
            <div className="text-2xl font-black text-amber-700">
              {formatYen(report.totalMaterialLossCost)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              未使用戻し目安: {formatYen(report.totalMaterialReturnCost)}
            </div>
          </CardContent>
        </Card>
      </div>

      {loading ? (
        <div className="py-16 text-center text-slate-500">
          <Loader2 className="h-8 w-8 animate-spin mx-auto mb-2" />
          月次レポートを集計中...
        </div>
      ) : (
        <>
          <Card className="border-slate-200 shadow-sm overflow-hidden">
            <CardHeader className="bg-slate-50 border-b py-3">
              <CardTitle className="text-base font-bold text-slate-800">
                製品別 サマリ（{selectedMonth}）
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table className="min-w-[780px] text-xs">
                <TableHeader className="bg-slate-50">
                  <TableRow>
                    <TableHead>製品名</TableHead>
                    <TableHead className="text-right">製造件数</TableHead>
                    <TableHead className="text-right">実績(c/s)</TableHead>
                    <TableHead className="text-right">平均歩留まり</TableHead>
                    <TableHead className="text-right">原料費/c/s</TableHead>
                    <TableHead className="text-right">資材費/c/s</TableHead>
                    <TableHead className="text-right">原価目安/c/s</TableHead>
                    <TableHead className="text-right">推定原価計</TableHead>
                    <TableHead className="text-right">資材ロス目安</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.byProduct.map((row) => (
                    <TableRow key={row.productId} className="tabular-nums">
                      <TableCell className="font-bold text-slate-800">
                        <div>{row.productName}</div>
                        <div className="text-[11px] font-normal text-slate-500 flex items-center gap-1.5">
                          <span>{row.variantName || row.productId}</span>
                          {row.hasMissingUnitPrice && (
                            <Badge className="bg-amber-100 text-amber-800 border-none text-[9px] py-0 px-1">
                              一部単価未設定
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">{row.planCount}</TableCell>
                      <TableCell className="text-right font-bold">
                        {row.actualEquivalentCs.toLocaleString("ja-JP")}
                      </TableCell>
                      <TableCell
                        className={`text-right font-bold ${
                          row.yieldPercent >= 95
                            ? "text-emerald-700"
                            : row.yieldPercent >= 88
                              ? "text-amber-700"
                              : "text-red-700"
                        }`}
                      >
                        {row.yieldPercent.toFixed(1)}%
                      </TableCell>
                      <TableCell className="text-right">{formatYen(row.rawCostPerCs)}</TableCell>
                      <TableCell className="text-right">
                        {formatYen(row.packagingCostPerCs)}
                      </TableCell>
                      <TableCell className="text-right font-black text-blue-800">
                        {formatYen(row.totalCostPerCs)}
                      </TableCell>
                      <TableCell className="text-right font-bold">
                        {formatYen(row.totalEstimatedCost)}
                      </TableCell>
                      <TableCell className="text-right text-amber-700 font-bold">
                        {row.materialLossCost > 0 ? formatYen(row.materialLossCost) : "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                  {report.byProduct.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-12 text-slate-400 font-bold">
                        {selectedMonth} の完了済み製造実績はありません。
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-sm overflow-hidden">
            <CardHeader className="bg-slate-50 border-b py-3">
              <CardTitle className="text-base font-bold text-slate-800">
                ロット別 詳細
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table className="min-w-[740px] text-xs">
                <TableHeader className="bg-slate-50">
                  <TableRow>
                    <TableHead>製造日</TableHead>
                    <TableHead>Lot番号</TableHead>
                    <TableHead>製品名</TableHead>
                    <TableHead className="text-right">計画 / 実績(個)</TableHead>
                    <TableHead className="text-right">歩留まり</TableHead>
                    <TableHead className="text-right">原価目安/c/s</TableHead>
                    <TableHead className="text-right">資材追加ロス</TableHead>
                    <TableHead className="text-right">未使用戻し</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.byLot.map((row) => (
                    <TableRow key={row.planId} className="tabular-nums">
                      <TableCell className="font-mono text-slate-600">
                        {row.productionDate}
                      </TableCell>
                      <TableCell className="font-mono font-black text-blue-800">
                        {row.lotCode}
                      </TableCell>
                      <TableCell className="font-bold text-slate-800">{row.productName}</TableCell>
                      <TableCell className="text-right">
                        {row.plannedPcs.toLocaleString("ja-JP")} /{" "}
                        <strong>{row.actualPcs.toLocaleString("ja-JP")}</strong>
                      </TableCell>
                      <TableCell
                        className={`text-right font-bold ${
                          row.yieldPercent >= 95
                            ? "text-emerald-700"
                            : row.yieldPercent >= 88
                              ? "text-amber-700"
                              : "text-red-700"
                        }`}
                      >
                        {row.yieldPercent.toFixed(1)}%
                      </TableCell>
                      <TableCell className="text-right font-bold">
                        {formatYen(row.costPerCs)}
                      </TableCell>
                      <TableCell className="text-right text-amber-700 font-bold">
                        {row.materialLossCost > 0 ? formatYen(row.materialLossCost) : "-"}
                      </TableCell>
                      <TableCell className="text-right text-emerald-700 font-bold">
                        {row.materialReturnCost > 0 ? formatYen(row.materialReturnCost) : "-"}
                      </TableCell>
                    </TableRow>
                  ))}
                  {report.byLot.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-10 text-slate-400 font-bold">
                        対象月のロット実績はありません。
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
