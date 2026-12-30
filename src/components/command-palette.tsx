"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  Beaker,
  BookOpen,
  Database,
  Factory,
  Home,
  LineChart,
  Loader2,
  Package,
  Search,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Users,
  FileSearch,
  BarChart3,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";

type NavEntry = {
  title: string;
  href: string;
  keywords: string;
  adminOnly?: boolean;
  icon: typeof Home;
};

type QuickHit = {
  id: string;
  group: "Lot・製品在庫" | "受注" | "品目";
  title: string;
  subtitle: string;
  href: string;
};

const NAV_ENTRIES: NavEntry[] = [
  { title: "ダッシュボード", href: "/", keywords: "home ホーム 概要 アラート", icon: Home },
  { title: "受注管理", href: "/orders", keywords: "orders 注文 ガント", icon: ShoppingCart },
  { title: "製造管理", href: "/production", keywords: "production 計画 Lot 計量", icon: Factory },
  { title: "月次レポート (原価・歩留まり・資材ロス)", href: "/reports", keywords: "report レポート 原価 歩留まり ロス 月次", icon: BarChart3 },
  { title: "在庫管理・棚卸", href: "/inventory", keywords: "inventory stock 棚卸 予測", icon: Package },
  { title: "キープサンプル", href: "/keep-samples", keywords: "sample QR ラベル", icon: Beaker },
  { title: "入荷管理・発注", href: "/arrivals", keywords: "arrivals 発注 受入", icon: ArrowDownToLine },
  { title: "出荷管理", href: "/shipments", keywords: "shipments FEFO 引当 出荷", icon: Truck },
  { title: "QR出荷管理表 (複数ロット内訳)", href: "/shipments/sheet", keywords: "shipments sheet qr 複数ロット 出荷管理表 YO-29", icon: Truck },
  { title: "加熱記録(フジスチーミー)", href: "/fuji-steamy", keywords: "fuji steamy CSV 加熱", icon: LineChart },
  { title: "トレース (追跡)", href: "/traceability", keywords: "trace lot qr 監査", icon: Search },
  { title: "マスタ管理", href: "/master", keywords: "master bom 製品 出荷先", icon: Database },
  { title: "HACCP・衛生管理", href: "/haccp", keywords: "haccp 衛生 点検", icon: ShieldCheck },
  { title: "操作マニュアル", href: "/manual", keywords: "manual help 説明書", icon: BookOpen },
  { title: "監査ログ (管理者専用)", href: "/audit-logs", keywords: "audit log 監査", adminOnly: true, icon: FileSearch },
  { title: "来場者記録 (管理者専用)", href: "/visitor-logs", keywords: "visitor 個人情報 来場者", adminOnly: true, icon: Users },
];

export function CommandPalette() {
  const router = useRouter();
  const { isLoggedIn, canViewAdminOnly } = useAuth();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [hits, setHits] = useState<QuickHit[]>([]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const visibleNavs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NAV_ENTRIES.filter((item) => {
      if (item.adminOnly && !canViewAdminOnly) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.href.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
      );
    });
  }, [query, canViewAdminOnly]);

  const shouldSearch = open && isLoggedIn && query.trim().length >= 2;
  const visibleHits = shouldSearch ? hits : [];
  const isSearching = shouldSearch && loading;

  useEffect(() => {
    const q = query.trim();
    if (!open || !isLoggedIn || q.length < 2) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        try {
          // 個人情報・健康情報・管理者専用監査ログは横断検索対象外とする
          const safePattern = `%${q.replace(/[%_,]/g, "")}%`;
          const [lotsRes, ordersRes, itemsRes] = await Promise.all([
            supabase
              .from("product_stocks")
              .select("id, lot_code, expiry_date, products(name)")
              .ilike("lot_code", safePattern)
              .limit(5),
            supabase
              .from("orders")
              .select("id, customer_order_no, planned_ship_date, customers(name)")
              .ilike("customer_order_no", safePattern)
              .limit(5),
            supabase
              .from("items")
              .select("id, name, item_type")
              .ilike("name", safePattern)
              .limit(5),
          ]);

          if (cancelled) return;
          const nextHits: QuickHit[] = [];

          (lotsRes.data ?? []).forEach((row) => {
            const pName = Array.isArray(row.products)
              ? row.products[0]?.name
              : (row.products as { name?: string } | null)?.name;
            nextHits.push({
              id: `lot-${row.id}`,
              group: "Lot・製品在庫",
              title: row.lot_code,
              subtitle: `${pName ?? "製品"} / 期限: ${row.expiry_date ?? "-"}`,
              href: `/traceability?lot=${encodeURIComponent(row.lot_code)}`,
            });
          });

          (ordersRes.data ?? []).forEach((row) => {
            const cName = Array.isArray(row.customers)
              ? row.customers[0]?.name
              : (row.customers as { name?: string } | null)?.name;
            nextHits.push({
              id: `ord-${row.id}`,
              group: "受注",
              title: `発注番号: ${row.customer_order_no || row.id}`,
              subtitle: `${cName ?? "出荷先"} / 出荷予定: ${row.planned_ship_date ?? "-"}`,
              href: "/orders",
            });
          });

          (itemsRes.data ?? []).forEach((row) => {
            nextHits.push({
              id: `item-${row.id}`,
              group: "品目",
              title: row.name,
              subtitle: row.item_type === "raw_material" ? "原材料" : "資材",
              href: "/inventory",
            });
          });

          setHits(nextHits);
        } catch {
          if (!cancelled) setHits([]);
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, isLoggedIn, query]);

  const navigate = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-9 px-3 border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white text-xs font-medium gap-1.5 whitespace-nowrap shrink-0"
        title="横断検索・画面ジャンプ (Ctrl+K)"
      >
        <Search className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
        <span className="hidden md:inline">検索</span>
        <kbd className="hidden lg:inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
          Ctrl+K
        </kbd>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg bg-white dark:bg-slate-900 p-0 overflow-hidden gap-0 border border-slate-200 dark:border-slate-700">
          <DialogHeader className="px-4 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800">
            <DialogTitle className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Search className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              横断検索・クイック移動
            </DialogTitle>
          </DialogHeader>
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="画面名・Lot番号・発注番号・品目名を入力..."
              className="h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700"
            />
            {!isLoggedIn && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-1.5">
                未ログイン時は画面移動のみ可能です（Fail Closed）。データ検索はログイン後に利用できます。
              </p>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto p-2 space-y-3">
            {isSearching && (
              <div className="py-4 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> 業務データを検索中...
              </div>
            )}

            {visibleHits.length > 0 && (
              <div>
                <div className="px-2 py-1 text-[10px] font-bold text-slate-400">データ検索結果</div>
                <div className="space-y-1">
                  {visibleHits.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      onClick={() => navigate(hit.href)}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-blue-50 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-800 truncate">{hit.title}</div>
                        <div className="text-[11px] text-slate-500 truncate">{hit.subtitle}</div>
                      </div>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {hit.group}
                      </Badge>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="px-2 py-1 text-[10px] font-bold text-slate-400">画面ショートカット</div>
              <div className="space-y-0.5">
                {visibleNavs.map((nav) => {
                  const Icon = nav.icon;
                  return (
                    <button
                      key={nav.href}
                      type="button"
                      onClick={() => navigate(nav.href)}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-100 flex items-center gap-2.5 text-sm font-medium text-slate-700 transition-colors"
                    >
                      <Icon className="h-4 w-4 text-slate-400 shrink-0" />
                      <span className="truncate">{nav.title}</span>
                    </button>
                  );
                })}
                {visibleNavs.length === 0 && (
                  <div className="px-3 py-4 text-xs text-slate-400 text-center">
                    該当する画面が見つかりません
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
