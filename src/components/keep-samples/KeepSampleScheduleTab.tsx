"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AlertTriangle, CalendarClock, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import {
  buildKeepSampleSchedule,
  type SampleScheduleStatus,
} from "@/lib/erp-extensions";

type SampleForSchedule = {
  id: string;
  management_no: string;
  lot_code: string;
  production_date: string;
  expiry_date: string;
  saved_quantity: number;
  used_quantity: number;
  products?: { name?: string | null; variant_name?: string | null } | null;
};

type SensoryRow = {
  lot_code: string;
  test_date: string;
};

type FilterKey = "action" | "all" | "completed" | "upcoming";

const STATUS_META: Record<
  SampleScheduleStatus,
  { label: string; badgeClass: string }
> = {
  overdue: { label: "期限超過", badgeClass: "bg-red-100 text-red-800 border-red-200" },
  due_soon: { label: "30日以内", badgeClass: "bg-amber-100 text-amber-800 border-amber-200" },
  completed: { label: "実施済み", badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  upcoming: { label: "予定", badgeClass: "bg-slate-100 text-slate-600 border-slate-200" },
};

export function KeepSampleScheduleTab({ samples }: { samples: SampleForSchedule[] }) {
  const [sensoryTests, setSensoryTests] = useState<SensoryRow[]>([]);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [errorMsg, setErrorMsg] = useState("");
  const [filter, setFilter] = useState<FilterKey>("action");

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("sensory_tests")
          .select("lot_code, test_date")
          .order("test_date", { ascending: false })
          .limit(2000);
        if (error) throw error;
        if (!cancelled) {
          setSensoryTests(
            ((data ?? []) as Array<{ lot_code?: string | null; test_date?: string | null }>).map(
              (r) => ({
                lot_code: String(r.lot_code ?? ""),
                test_date: String(r.test_date ?? ""),
              }),
            ),
          );
        }
      } catch (err) {
        console.error("Sensory tests fetch error:", err);
        if (!cancelled) {
          setErrorMsg("官能検査履歴の取得に失敗しました。予定日のみで表示しています。");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const schedule = useMemo(
    () => buildKeepSampleSchedule({ samples, sensoryTests }),
    [samples, sensoryTests],
  );

  const visibleEntries = useMemo(() => {
    if (filter === "action") {
      return schedule.entries.filter(
        (e) => e.status === "overdue" || e.status === "due_soon",
      );
    }
    if (filter === "completed") {
      return schedule.entries.filter((e) => e.status === "completed");
    }
    if (filter === "upcoming") {
      return schedule.entries.filter((e) => e.status === "upcoming").slice(0, 100);
    }
    return schedule.entries.slice(0, 200);
  }, [schedule, filter]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card className="border-red-200 bg-red-50/60">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <div className="text-xs font-bold text-red-700">期限超過（未実施）</div>
              <div className="text-2xl font-black text-red-800 tabular-nums mt-0.5">
                {schedule.overdueCount} <span className="text-xs font-bold">件</span>
              </div>
            </div>
            <AlertTriangle className="w-7 h-7 text-red-500" />
          </CardContent>
        </Card>
        <Card className="border-amber-200 bg-amber-50/60">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <div className="text-xs font-bold text-amber-700">30日以内に検査予定</div>
              <div className="text-2xl font-black text-amber-800 tabular-nums mt-0.5">
                {schedule.dueSoonCount} <span className="text-xs font-bold">件</span>
              </div>
            </div>
            <CalendarClock className="w-7 h-7 text-amber-500" />
          </CardContent>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/60">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <div className="text-xs font-bold text-emerald-700">検査実施済み</div>
              <div className="text-2xl font-black text-emerald-800 tabular-nums mt-0.5">
                {schedule.completedCount} <span className="text-xs font-bold">件</span>
              </div>
            </div>
            <CheckCircle2 className="w-7 h-7 text-emerald-500" />
          </CardContent>
        </Card>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 font-bold">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: "action", label: `要対応 (${schedule.overdueCount + schedule.dueSoonCount})` },
              { key: "upcoming", label: `今後の予定 (${schedule.upcomingCount})` },
              { key: "completed", label: `実施済み (${schedule.completedCount})` },
              { key: "all", label: "すべて" },
            ] as Array<{ key: FilterKey; label: string }>
          ).map((item) => (
            <Button
              key={item.key}
              size="sm"
              variant={filter === item.key ? "default" : "outline"}
              onClick={() => setFilter(item.key)}
              className={
                filter === item.key
                  ? "bg-blue-700 hover:bg-blue-800 text-white font-bold h-8 text-xs"
                  : "font-bold h-8 text-xs"
              }
            >
              {item.label}
            </Button>
          ))}
        </div>

        <Link href="/sensory-tests">
          <Button size="sm" variant="outline" className="h-8 text-xs font-bold border-pink-200 text-pink-700 hover:bg-pink-50">
            官能検査実施表を開く
            <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
          </Button>
        </Link>
      </div>

      <div className="bg-white border rounded-lg shadow-sm overflow-x-auto">
        {loading ? (
          <div className="py-12 text-center text-slate-500 text-xs">
            <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
            経時検査スケジュールを照合中...
          </div>
        ) : (
          <Table className="min-w-[780px] text-xs">
            <TableHeader className="bg-slate-50">
              <TableRow>
                <TableHead>状態</TableHead>
                <TableHead>検査節目</TableHead>
                <TableHead>予定日</TableHead>
                <TableHead>管理番号 / Lot</TableHead>
                <TableHead>製品名</TableHead>
                <TableHead className="text-right">残数</TableHead>
                <TableHead>官能検査日</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleEntries.map((entry) => {
                const meta = STATUS_META[entry.status];
                return (
                  <TableRow key={entry.key} className="tabular-nums">
                    <TableCell>
                      <Badge variant="outline" className={`text-[10px] py-0 px-2 ${meta.badgeClass}`}>
                        {meta.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-bold text-slate-800">
                      {entry.milestoneLabel}
                    </TableCell>
                    <TableCell className="font-mono">
                      <div>{entry.targetDate}</div>
                      {entry.status !== "completed" && (
                        <div
                          className={`text-[10px] ${
                            entry.daysUntil < 0 ? "text-red-600 font-bold" : "text-slate-400"
                          }`}
                        >
                          {entry.daysUntil < 0
                            ? `${Math.abs(entry.daysUntil)}日超過`
                            : `あと${entry.daysUntil}日`}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-bold text-blue-800">{entry.managementNo}</div>
                      <div className="font-mono text-[11px] text-slate-500">{entry.lotCode}</div>
                    </TableCell>
                    <TableCell className="font-bold text-slate-800">{entry.productName}</TableCell>
                    <TableCell className="text-right font-bold">
                      {entry.remainingQty} 個
                    </TableCell>
                    <TableCell className="font-mono text-slate-600">
                      {entry.matchedTestDate ?? "-"}
                    </TableCell>
                  </TableRow>
                );
              })}
              {visibleEntries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-12 text-slate-400 font-bold">
                    {filter === "action"
                      ? "現在、期限超過または30日以内に予定されている経時検査はありません。"
                      : "該当する検査スケジュールはありません。"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </div>

      <p className="text-[11px] text-slate-500">
        ※残数が1個以上の保管中サンプルについて、製造日から 1年・2年・3年・4年・5年・5年6ヶ月 の節目を自動抽出し、予定日45日前以降の官能検査記録（<code className="font-mono">sensory_tests</code>）とLot番号で照合しています。
      </p>
    </div>
  );
}
