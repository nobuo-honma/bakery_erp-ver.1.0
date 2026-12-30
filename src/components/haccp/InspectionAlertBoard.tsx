"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import {
  evaluateInspectionStatuses,
  type InspectionAlertLevel,
  type InspectionStatusItem,
} from "@/lib/erp-extensions";

const LEVEL_META: Record<
  InspectionAlertLevel,
  { badgeClass: string; rowClass: string }
> = {
  ng_alert: {
    badgeClass: "bg-red-600 text-white border-none",
    rowClass: "bg-red-50/70 hover:bg-red-50",
  },
  overdue: {
    badgeClass: "bg-red-100 text-red-800 border-red-200",
    rowClass: "bg-red-50/40 hover:bg-red-50/70",
  },
  missing_today: {
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
    rowClass: "bg-amber-50/40 hover:bg-amber-50/70",
  },
  ok: {
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
    rowClass: "hover:bg-slate-50",
  },
  reference: {
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    rowClass: "hover:bg-slate-50",
  },
};

export function InspectionAlertBoard() {
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [summary, setSummary] = useState<{
    okCount: number;
    missingCount: number;
    overdueCount: number;
    ngAlertCount: number;
    items: InspectionStatusItem[];
  } | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const [scaleRes, areaRes, cleanRes, facilityRes, mfgRes, wasteRes, recvRes] =
          await Promise.all([
            supabase
              .from("scale_checks")
              .select(
                "check_date, status_a, status_b, status_c, d1_diff, d2_diff, d3_diff, d4_diff, d5_diff",
              )
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("area_cleaning_checks")
              .select("check_date")
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("cleaning_checks")
              .select("check_date")
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("facility_checks")
              .select("check_date")
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("manufacturing_checks")
              .select("check_date")
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("waste_checks")
              .select("check_date")
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
            supabase
              .from("material_receiving_checks")
              .select("check_date")
              .order("check_date", { ascending: false })
              .limit(1)
              .maybeSingle(),
          ]);

        const scaleRow = scaleRes.data as Record<string, unknown> | null;
        let scaleNg = false;
        let scaleNgDetail = "";
        if (scaleRow) {
          const statusNg =
            scaleRow.status_a === "ng" ||
            scaleRow.status_b === "ng" ||
            scaleRow.status_c === "ng";
          const diffs = [
            scaleRow.d1_diff,
            scaleRow.d2_diff,
            scaleRow.d3_diff,
            scaleRow.d4_diff,
            scaleRow.d5_diff,
          ]
            .map((v) => (v === null || v === undefined || v === "" ? null : Number(v)))
            .filter((v): v is number => v !== null && Number.isFinite(v));
          const diffOver = diffs.some((d) => Math.abs(d) > 0.2);
          if (statusNg || diffOver) {
            scaleNg = true;
            scaleNgDetail = diffOver
              ? "直近点検で誤差 ±0.2g 超過あり"
              : "直近点検で NG 判定あり";
          }
        }

        const evaluated = evaluateInspectionStatuses([
          {
            key: "scale_checks",
            code: "YO-15",
            title: "電子はかり 日常点検・誤差校正",
            href: "/scale-checks",
            cadence: "daily",
            cadenceLabel: "毎日",
            lastCheckDate: (scaleRow?.check_date as string | null) ?? null,
            hasNgAlert: scaleNg,
            ngDetail: scaleNgDetail,
          },
          {
            key: "area_cleaning_checks",
            code: "YO-21",
            title: "エリア清掃チェック表",
            href: "/area-cleaning-checks",
            cadence: "daily",
            cadenceLabel: "毎日",
            lastCheckDate: (areaRes.data?.check_date as string | null) ?? null,
          },
          {
            key: "cleaning_checks",
            code: "YO-22",
            title: "機械清掃・点検チェック表",
            href: "/cleaning-checks",
            cadence: "daily",
            cadenceLabel: "毎日・週・月",
            lastCheckDate: (cleanRes.data?.check_date as string | null) ?? null,
          },
          {
            key: "facility_checks",
            code: "YO-26",
            title: "施設設備チェック表",
            href: "/facility-checks",
            cadence: "daily",
            cadenceLabel: "毎日",
            lastCheckDate: (facilityRes.data?.check_date as string | null) ?? null,
          },
          {
            key: "manufacturing_checks",
            code: "YO-27",
            title: "製造施設チェック表",
            href: "/manufacturing-checks",
            cadence: "daily",
            cadenceLabel: "日次・月次・四半期",
            lastCheckDate: (mfgRes.data?.check_date as string | null) ?? null,
          },
          {
            key: "waste_checks",
            code: "YO-41",
            title: "廃棄物チェック表",
            href: "/waste-checks",
            cadence: "daily",
            cadenceLabel: "毎日",
            lastCheckDate: (wasteRes.data?.check_date as string | null) ?? null,
          },
          {
            key: "material_receiving_checks",
            code: "YO-14",
            title: "原材料受入台帳",
            href: "/material-receiving",
            cadence: "as_needed",
            cadenceLabel: "入荷時",
            lastCheckDate: (recvRes.data?.check_date as string | null) ?? null,
          },
        ]);

        if (!cancelled) setSummary(evaluated);
      } catch (err) {
        console.error("Inspection alert fetch error:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  if (!isSupabaseConfigured) {
    return null;
  }

  return (
    <Card className="mb-6 border-slate-200 shadow-sm overflow-hidden">
      <CardHeader className="bg-slate-50 border-b py-3 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-600" />
            設備校正・点検期限アラート一覧
          </CardTitle>
          {summary && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold tabular-nums">
              {summary.ngAlertCount > 0 && (
                <Badge className="bg-red-600 text-white border-none">
                  <ShieldAlert className="w-3 h-3 mr-1" />
                  異常判定 {summary.ngAlertCount}件
                </Badge>
              )}
              {summary.overdueCount > 0 && (
                <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">
                  <AlertTriangle className="w-3 h-3 mr-1" />
                  期限超過 {summary.overdueCount}件
                </Badge>
              )}
              {summary.missingCount > 0 && (
                <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                  本日未実施 {summary.missingCount}件
                </Badge>
              )}
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                <CheckCircle2 className="w-3 h-3 mr-1" />
                本日済 {summary.okCount}件
              </Badge>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <div className="py-6 text-center text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1" />
            各点検記録の最新状況を確認中...
          </div>
        ) : !summary ? (
          <div className="py-4 px-4 text-xs text-slate-500">
            点検状況を取得できませんでした。
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {summary.items.map((item) => {
              const meta = LEVEL_META[item.level];
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-4 py-2.5 text-xs transition-colors ${meta.rowClass}`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[10px] text-slate-400 w-12 shrink-0">
                      {item.code}
                    </span>
                    <span className="font-bold text-slate-800 truncate">{item.title}</span>
                    <span className="text-[10px] text-slate-400 hidden md:inline shrink-0">
                      ({item.cadenceLabel})
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 tabular-nums ml-auto">
                    <span className="font-mono text-[11px] text-slate-500">
                      最終: {item.lastCheckDate ?? "なし"}
                    </span>
                    <Badge variant="outline" className={`text-[10px] py-0 px-2 ${meta.badgeClass}`}>
                      {item.statusLabel}
                    </Badge>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
