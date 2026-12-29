"use client";

import { useCallback, useEffect, useState } from "react";
import { isSupabaseConfigured, SUPABASE_UNCONFIGURED_MESSAGE, supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Factory,
  Package,
  RefreshCw,
  ShieldAlert,
  ShoppingCart,
  Trash2,
  Truck,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import Link from "next/link";
import { addDaysYMD, formatDateYMD, getTodayString, parseLocalDate } from "@/lib/date-utils";
import {
  calculateInventoryForecast,
  type BomRule,
  type ForecastInputArrival,
  type ForecastInputPlan,
} from "@/lib/bom-calculator";
import type { ItemStock } from "@/components/inventory/types";

type InventoryItem = {
  id: string;
  name: string;
  item_type: "raw_material" | "material";
  unit: string;
  unit_size: number;
  unit_price: number;
  safety_stock: number;
  item_stocks?: Array<{ quantity: number | null }> | { quantity: number | null } | null;
};

type ForecastShortageAlert = {
  itemId: string;
  itemName: string;
  unit: string;
  shortageDate: string;
  projectedQty: number;
  shortageQty: number;
};

type OrderRow = {
  id: string;
  planned_ship_date: string;
  desired_ship_date: string;
  status: string;
  quantity: number;
  customer_order_no: string;
  customers?: { name?: string | null } | Array<{ name?: string | null }> | null;
  products?: { name?: string | null; variant_name?: string | null; unit_per_cs?: number | null } | Array<{ name?: string | null; variant_name?: string | null; unit_per_cs?: number | null }> | null;
  production_plans?: Array<{ production_date: string; planned_cs: number; status: string }> | null;
  progressPercent?: number;
  completedCs?: number;
  completionDateStr?: string;
  shipAvailableDateStr?: string;
  shipAvailableDateObj?: Date | null;
  isFullyPlanned?: boolean;
};

type ProductStockRow = {
  lot_code: string;
  total_pieces: number;
  expiry_date: string;
  products?: { name?: string | null; unit_per_cs?: number | null } | null;
};

type KeepSampleRow = {
  management_no: string;
  saved_quantity: number;
  used_quantity: number;
  expiry_date: string;
  products?: { name?: string | null } | null;
};

type MissingQualityLot = {
  lotCode: string;
  productionDate: string;
  productName: string;
  missingSensory: boolean;
  missingKeepSample: boolean;
  missingFujiCsv: boolean;
};

type RoleView = "all" | "sales" | "production" | "warehouse";

type OrderGroup = {
  groupId: string;
  customerName: string;
  customerOrderNo: string;
  plannedShipDate: string;
  desiredShipDate: string;
  status: string;
  items: OrderRow[];
  totalProgress: number;
  totalCompletedCs: number;
  totalQuantityCs: number;
  isLate: boolean;
  shipWarning: boolean;
  completionDateStr: string;
  shipAvailableDateStr: string;
};

const QUICK_LINKS = [
  { href: "/orders", label: "受注管理", icon: ShoppingCart },
  { href: "/production", label: "製造管理", icon: Factory },
  { href: "/inventory", label: "在庫・棚卸", icon: Package },
  { href: "/shipments", label: "出荷引当", icon: Truck },
  { href: "/arrivals", label: "入荷・発注", icon: ArrowDownToLine },
  { href: "/haccp", label: "HACCP記録", icon: ClipboardCheck },
];

const getSingleProduct = (
  p: { name?: string | null; variant_name?: string | null; unit_per_cs?: number | null } | Array<{ name?: string | null; variant_name?: string | null; unit_per_cs?: number | null }> | null | undefined
): { name?: string | null; variant_name?: string | null; unit_per_cs?: number | null } | null => {
  if (!p) return null;
  return Array.isArray(p) ? p[0] : p;
};

const getSingleCustomer = (
  c: { name?: string | null } | Array<{ name?: string | null }> | null | undefined
): { name?: string | null } | null => {
  if (!c) return null;
  return Array.isArray(c) ? c[0] : c;
};

const formatJaDate = (dateStr: string) =>
  parseLocalDate(dateStr).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });

const formatTodayLabel = () =>
  parseLocalDate(getTodayString()).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  });

function DashboardSkeleton() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="読み込み中">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-8 w-44 rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="h-4 w-56 rounded bg-slate-200/70 dark:bg-slate-800/70" />
        </div>
        <div className="h-10 w-64 rounded-lg bg-slate-200 dark:bg-slate-800" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-11 rounded-lg bg-slate-200/70 dark:bg-slate-800/70" />
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
        <div className="lg:col-span-5 h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { canEdit } = useAuth();
  const [loading, setLoading] = useState(true);

  const [alerts, setAlerts] = useState<{ shortages: string[]; warnings: string[]; total: number }>({
    shortages: [],
    warnings: [],
    total: 0,
  });
  const [forecastShortages, setForecastShortages] = useState<ForecastShortageAlert[]>([]);
  const [forecastError, setForecastError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [todayProd, setTodayProd] = useState<{ totalCs: number; detail: string }>({
    totalCs: 0,
    detail: "予定なし",
  });
  const [todayShip, setTodayShip] = useState<{ totalCs: number; detail: string }>({
    totalCs: 0,
    detail: "予定なし",
  });
  const [ongoingGroups, setOngoingGroups] = useState<OrderGroup[]>([]);
  const [expiringProducts, setExpiringProducts] = useState<ProductStockRow[]>([]);
  const [expiredSamples, setExpiredSamples] = useState<KeepSampleRow[]>([]);
  const [missingHaccp, setMissingHaccp] = useState<string[]>([]);
  const [missingQualityLots, setMissingQualityLots] = useState<MissingQualityLot[]>([]);
  const [roleView, setRoleView] = useState<RoleView>("all");

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setConnectionError(null);
    const todayStr = getTodayString();

    if (!isSupabaseConfigured) {
      setAlerts({ shortages: [], warnings: [], total: 0 });
      setForecastShortages([]);
      setForecastError(SUPABASE_UNCONFIGURED_MESSAGE);
      setTodayProd({ totalCs: 0, detail: "未接続" });
      setTodayShip({ totalCs: 0, detail: "未接続" });
      setOngoingGroups([]);
      setExpiringProducts([]);
      setExpiredSamples([]);
      setMissingHaccp([]);
      setMissingQualityLots([]);
      setConnectionError(SUPABASE_UNCONFIGURED_MESSAGE);
      setLoading(false);
      return;
    }

    try {
      const threeMonthsLater = parseLocalDate(todayStr);
      threeMonthsLater.setMonth(threeMonthsLater.getMonth() + 3);
      const limitStr = formatDateYMD(threeMonthsLater);
      const thirtyDaysAgo = addDaysYMD(todayStr, -30);

      const [
        itemsResult,
        bomsResult,
        plansResult,
        arrivalsResult,
        prodResult,
        shipResult,
        ordersResult,
        expProductsResult,
        expSamplesResult,
        yo21,
        yo22,
        yo26,
        yo41,
        recentCompletedResult,
      ] = await Promise.all([
        supabase
          .from("items")
          .select("id, name, item_type, unit, unit_size, unit_price, safety_stock, item_stocks(quantity)"),
        supabase.from("bom").select("product_id, item_id, basis_type, usage_rate"),
        supabase
          .from("production_plans")
          .select("product_id, production_date, production_kg, planned_cs, status")
          .eq("status", "planned"),
        supabase
          .from("arrivals")
          .select("item_id, expected_date, quantity, status")
          .in("status", ["pending", "arrived"]),
        supabase
          .from("production_plans")
          .select("planned_cs, products(name)")
          .eq("production_date", todayStr),
        supabase
          .from("orders")
          .select("quantity, customers(name), products(unit_per_cs)")
          .eq("planned_ship_date", todayStr)
          .neq("status", "shipped"),
        supabase
          .from("orders")
          .select("id, planned_ship_date, desired_ship_date, status, quantity, customer_order_no, customers(name), products(name, variant_name, unit_per_cs), production_plans(production_date, planned_cs, status)")
          .in("status", ["received", "in_production"])
          .order("planned_ship_date", { ascending: true }),
        supabase
          .from("product_stocks")
          .select("lot_code, total_pieces, expiry_date, products(name, unit_per_cs)")
          .lte("expiry_date", limitStr)
          .gt("total_pieces", 0)
          .order("expiry_date", { ascending: true }),
        supabase
          .from("keep_samples")
          .select("management_no, saved_quantity, used_quantity, expiry_date, products(name)")
          .lt("expiry_date", todayStr)
          .order("expiry_date", { ascending: true }),
        supabase.from("area_cleaning_checks").select("id").eq("check_date", todayStr).maybeSingle(),
        supabase.from("cleaning_checks").select("id").eq("check_date", todayStr).maybeSingle(),
        supabase.from("facility_checks").select("id").eq("check_date", todayStr).maybeSingle(),
        supabase.from("waste_checks").select("id").eq("check_date", todayStr).maybeSingle(),
        supabase
          .from("production_plans")
          .select("lot_code, production_date, products(name)")
          .eq("status", "completed")
          .gte("production_date", thirtyDaysAgo)
          .not("lot_code", "is", null)
          .order("production_date", { ascending: false })
          .limit(50),
      ]);

      const { data: itemsData, error: itemsError } = itemsResult;
      const shortages: string[] = [];
      const warnings: string[] = [];
      if (itemsData) {
        itemsData.forEach((item: InventoryItem) => {
          const qty = Array.isArray(item.item_stocks)
            ? (item.item_stocks[0]?.quantity || 0)
            : (item.item_stocks?.quantity || 0);
          if (item.safety_stock > 0) {
            if (qty < item.safety_stock) shortages.push(item.name);
            else if (qty < item.safety_stock * 1.5) warnings.push(item.name);
          }
        });
      }
      setAlerts({ shortages, warnings, total: shortages.length + warnings.length });

      const forecastErrorResult =
        itemsError || bomsResult.error || plansResult.error || arrivalsResult.error;
      if (forecastErrorResult) {
        console.error("Dashboard shortage forecast fetch error:", forecastErrorResult);
        setForecastError("原材料の不足予測を取得できませんでした。時間をおいて再読み込みしてください。");
        setForecastShortages([]);
        setConnectionError(
          forecastErrorResult.message ||
            "データベースに接続できませんでした。接続設定・通信状況を確認してください。",
        );
      } else {
        setForecastError(null);
        const forecastItems = ((itemsData ?? []) as InventoryItem[]).map((item) => {
          const stock = Array.isArray(item.item_stocks)
            ? item.item_stocks[0]?.quantity
            : item.item_stocks?.quantity;
          return {
            id: item.id,
            name: item.name,
            item_type: item.item_type,
            unit: item.unit,
            unit_size: item.unit_size || 1,
            unit_price: item.unit_price || 0,
            safety_stock: item.safety_stock || 0,
            current_qty: stock ?? 0,
          } satisfies ItemStock;
        });
        const forecast = calculateInventoryForecast({
          items: forecastItems,
          boms: (bomsResult.data ?? []) as BomRule[],
          plans: (plansResult.data ?? []) as ForecastInputPlan[],
          arrivals: (arrivalsResult.data ?? []) as ForecastInputArrival[],
          daysCount: 30,
          startDate: todayStr,
        });
        const alertLimit = addDaysYMD(todayStr, 14);
        const forecastAlerts = forecastItems
          .filter((item) => item.item_type === "raw_material")
          .flatMap((item) => {
            const safetyStock = Math.max(0, item.safety_stock);
            const shortageDate = forecast.dates.find(
              (date) =>
                date <= alertLimit &&
                forecast.byItemId[item.id][date].endQty < safetyStock,
            );
            if (!shortageDate) return [];
            const projectedQty = forecast.byItemId[item.id][shortageDate].endQty;
            return [{
              itemId: item.id,
              itemName: item.name,
              unit: item.unit,
              shortageDate,
              projectedQty,
              shortageQty: Math.max(0, safetyStock - projectedQty),
            }];
          })
          .sort((a, b) => a.shortageDate.localeCompare(b.shortageDate));
        setForecastShortages(forecastAlerts);
      }

      const prodData = prodResult.data;
      if (prodData && prodData.length > 0) {
        const typedProdData = prodData as unknown as Array<{
          planned_cs: number;
          products: { name?: string | null } | Array<{ name?: string | null }> | null;
        }>;
        const totalCs = typedProdData.reduce((sum: number, p) => sum + (p.planned_cs || 0), 0);
        const names = Array.from(
          new Set(
            typedProdData
              .map((p) => getSingleCustomer(p.products)?.name)
              .filter((name): name is string => typeof name === "string")
          )
        );
        const detail = names.slice(0, 2).join("・") + (names.length > 2 ? " 他" : "");
        setTodayProd({ totalCs, detail: detail || "品目未指定" });
      } else {
        setTodayProd({ totalCs: 0, detail: "予定なし" });
      }

      const shipData = shipResult.data;
      if (shipData && shipData.length > 0) {
        const typedShipData = shipData as unknown as OrderRow[];
        const totalCs = typedShipData.reduce((sum: number, o) => {
          const prod = getSingleProduct(o.products);
          const unit = prod?.unit_per_cs || 24;
          return sum + Math.floor((o.quantity || 0) / unit);
        }, 0);
        const names = Array.from(
          new Set(
            typedShipData
              .map((o) => getSingleCustomer(o.customers)?.name)
              .filter((name): name is string => typeof name === "string")
          )
        );
        const detail = names.slice(0, 2).join("・") + (names.length > 2 ? " 他" : "");
        setTodayShip({ totalCs, detail: detail || "出荷先未指定" });
      } else {
        setTodayShip({ totalCs: 0, detail: "予定なし" });
      }

      const ordersData = ordersResult.data;
      if (ordersData) {
        const groups: Record<string, OrderGroup> = {};
        const typedOrdersData = ordersData as unknown as OrderRow[];

        typedOrdersData.forEach((order) => {
          const parts = order.id.split("-");
          const gId = parts.length > 3 ? parts.slice(0, 3).join("-") : order.id;
          const plans = order.production_plans || [];
          const prod = getSingleProduct(order.products);
          const unitPerCs = prod?.unit_per_cs || 24;

          const completedPieces = plans
            .filter((p) => p.status === "completed")
            .reduce((sum: number, p) => sum + p.planned_cs * unitPerCs, 0);
          const plannedPieces = plans.reduce((sum: number, p) => sum + p.planned_cs * unitPerCs, 0);
          const progressPercent =
            order.quantity > 0 ? Math.min(100, Math.floor((completedPieces / order.quantity) * 100)) : 0;
          const isFullyPlanned = plannedPieces >= order.quantity;

          let completionDateStr = "未計画";
          let shipAvailableDateStr = "-";
          let shipAvailableDateObj = null;
          if (plans.length > 0) {
            const dates = plans.map((p) => parseLocalDate(p.production_date).getTime());
            const lastProdDate = new Date(Math.max(...dates));
            if (isFullyPlanned) {
              completionDateStr = `${lastProdDate.getFullYear()}/${lastProdDate.getMonth() + 1}/${lastProdDate.getDate()}`;
              const shipAvailable = new Date(lastProdDate);
              shipAvailable.setDate(shipAvailable.getDate() + 1);
              shipAvailableDateStr = `${shipAvailable.getFullYear()}/${shipAvailable.getMonth() + 1}/${shipAvailable.getDate()}`;
              shipAvailableDateObj = shipAvailable;
            } else {
              completionDateStr = "一部未計画";
            }
          }

          const completedCs = Math.floor(completedPieces / unitPerCs);
          const processedOrder: OrderRow = {
            ...order,
            progressPercent,
            completedCs,
            completionDateStr,
            shipAvailableDateStr,
            shipAvailableDateObj,
            isFullyPlanned,
          };

          const customerName = getSingleCustomer(order.customers)?.name || "不明な顧客";

          if (!groups[gId]) {
            groups[gId] = {
              groupId: gId,
              customerName,
              customerOrderNo: order.customer_order_no,
              plannedShipDate: order.planned_ship_date,
              desiredShipDate: order.desired_ship_date,
              status: order.status,
              items: [],
              totalProgress: 0,
              totalCompletedCs: 0,
              totalQuantityCs: 0,
              isLate: parseLocalDate(order.planned_ship_date) < parseLocalDate(todayStr),
              shipWarning: false,
              completionDateStr: "-",
              shipAvailableDateStr: "-",
            };
          }
          groups[gId].items.push(processedOrder);
        });

        Object.values(groups).forEach((g) => {
          let totalPieces = 0;
          let totalCompletedPieces = 0;
          let latestCompletionTime = 0;
          let allPlanned = true;
          g.items.forEach((item) => {
            const prod = getSingleProduct(item.products);
            const unit = prod?.unit_per_cs || 24;
            totalPieces += item.quantity;
            totalCompletedPieces += (item.completedCs || 0) * unit;
            g.totalQuantityCs += Math.floor(item.quantity / unit);
            g.totalCompletedCs += item.completedCs || 0;
            if (!item.isFullyPlanned) allPlanned = false;
            if (item.shipAvailableDateObj && item.shipAvailableDateObj.getTime() > latestCompletionTime) {
              latestCompletionTime = item.shipAvailableDateObj.getTime();
              g.completionDateStr = item.completionDateStr || "";
              g.shipAvailableDateStr = item.shipAvailableDateStr || "";
            }
          });
          g.totalProgress =
            totalPieces > 0 ? Math.min(100, Math.floor((totalCompletedPieces / totalPieces) * 100)) : 0;
          if (!allPlanned) g.completionDateStr = "一部未計画";
          if (latestCompletionTime > 0 && new Date(latestCompletionTime) > parseLocalDate(g.plannedShipDate)) {
            g.shipWarning = true;
          }
          if (g.items.some((i) => i.status === "in_production")) g.status = "in_production";
        });
        setOngoingGroups(Object.values(groups).slice(0, 10));
      } else {
        setOngoingGroups([]);
      }

      const expProducts = expProductsResult.data;
      if (expProducts) {
        setExpiringProducts(
          (expProducts as unknown as ProductStockRow[]).map((p) => ({
            lot_code: p.lot_code,
            total_pieces: p.total_pieces,
            expiry_date: p.expiry_date,
            products: getSingleProduct(p.products),
          }))
        );
      } else {
        setExpiringProducts([]);
      }

      const expSamples = expSamplesResult.data;
      if (expSamples) {
        const formattedExpSamples = (expSamples as unknown as KeepSampleRow[]).map((s) => ({
          management_no: s.management_no,
          saved_quantity: s.saved_quantity,
          used_quantity: s.used_quantity,
          expiry_date: s.expiry_date,
          products: getSingleCustomer(s.products),
        }));
        setExpiredSamples(formattedExpSamples.filter((s) => s.saved_quantity - s.used_quantity > 0));
      } else {
        setExpiredSamples([]);
      }

      const haccpCheck: string[] = [];
      if (!yo21.data) haccpCheck.push("清掃チェック(YO-21)");
      if (!yo22.data) haccpCheck.push("清掃・点検(YO-22)");
      if (!yo26.data) haccpCheck.push("施設設備(YO-26)");
      if (!yo41.data) haccpCheck.push("廃棄物(YO-41)");
      setMissingHaccp(haccpCheck);

      const recentCompleted = recentCompletedResult.data;
      if (recentCompleted && recentCompleted.length > 0) {
        const typedCompleted = recentCompleted as unknown as Array<{
          lot_code: string | null;
          production_date: string;
          products: { name?: string | null } | Array<{ name?: string | null }> | null;
        }>;
        const lotCodes = Array.from(
          new Set(typedCompleted.map((r) => r.lot_code).filter((v): v is string => Boolean(v)))
        );
        const workDates = Array.from(new Set(typedCompleted.map((r) => r.production_date)));

        const [sensoryRes, sampleRes, fujiRes] = await Promise.all([
          lotCodes.length > 0
            ? supabase.from("sensory_tests").select("lot_code").in("lot_code", lotCodes)
            : Promise.resolve({ data: [] as Array<{ lot_code: string | null }> }),
          lotCodes.length > 0
            ? supabase.from("keep_samples").select("lot_code").in("lot_code", lotCodes)
            : Promise.resolve({ data: [] as Array<{ lot_code: string | null }> }),
          workDates.length > 0
            ? supabase.from("fuji_steamy_logs").select("work_date, product_name").in("work_date", workDates)
            : Promise.resolve({
                data: [] as Array<{ work_date: string | null; product_name: string | null }>,
              }),
        ]);

        const sensorySet = new Set(
          (sensoryRes.data ?? []).map((r) => r.lot_code).filter((v): v is string => Boolean(v))
        );
        const sampleSet = new Set(
          (sampleRes.data ?? []).map((r) => r.lot_code).filter((v): v is string => Boolean(v))
        );
        const fujiByDate = new Map<string, string[]>();
        (fujiRes.data ?? []).forEach((r) => {
          if (!r.work_date) return;
          const list = fujiByDate.get(r.work_date) ?? [];
          if (r.product_name) list.push(r.product_name);
          fujiByDate.set(r.work_date, list);
        });

        const seenLots = new Set<string>();
        const missingList: MissingQualityLot[] = [];
        for (const row of typedCompleted) {
          if (!row.lot_code || seenLots.has(row.lot_code)) continue;
          seenLots.add(row.lot_code);
          const prod = getSingleCustomer(row.products);
          const fullName = prod?.name ?? "製品";
          const shortName = fullName.split(/\s+/)[0];
          const fujiNames = fujiByDate.get(row.production_date) ?? [];
          const hasFuji = fujiNames.some(
            (n) =>
              n === fullName ||
              n === shortName ||
              n.startsWith(shortName) ||
              fullName.startsWith(n)
          );
          const missingSensory = !sensorySet.has(row.lot_code);
          const missingKeepSample = !sampleSet.has(row.lot_code);
          const missingFujiCsv = !hasFuji;
          if (missingSensory || missingKeepSample || missingFujiCsv) {
            missingList.push({
              lotCode: row.lot_code,
              productionDate: row.production_date,
              productName: fullName,
              missingSensory,
              missingKeepSample,
              missingFujiCsv,
            });
          }
        }
        setMissingQualityLots(missingList.slice(0, 12));
      } else {
        setMissingQualityLots([]);
      }
    } catch (error) {
      console.error("Dashboard fetch error:", error);
      setForecastError("原材料の不足予測を取得できませんでした。時間をおいて再読み込みしてください。");
      setForecastShortages([]);
      setConnectionError("データの読み込み中にエラーが発生しました。通信状況を確認してください。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchDashboardData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchDashboardData]);

  if (loading) {
    return <DashboardSkeleton />;
  }

  const showOrders = roleView === "all" || roleView === "sales" || roleView === "production";
  const showMissingQuality = roleView === "all" || roleView === "production";
  const showForecast = roleView === "all" || roleView === "warehouse" || roleView === "production";
  const showSamples = roleView === "all" || roleView === "production";
  const showExpiring = roleView === "all" || roleView === "warehouse" || roleView === "sales";
  const hasLeftColumn = showOrders || showMissingQuality;
  const hasRightColumn = showForecast || showSamples || showExpiring;

  const roleTabs: Array<{ key: RoleView; label: string }> = [
    { key: "all", label: "全体" },
    { key: "sales", label: "営業・事務" },
    { key: "production", label: "製造" },
    { key: "warehouse", label: "倉庫" },
  ];

  const isUnconfigured = !isSupabaseConfigured;

  return (
    <div className="space-y-6">
      {/* --- ページヘッダー --- */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl md:text-[1.75rem] font-bold tracking-tight text-slate-900 dark:text-slate-100">
            ダッシュボード
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {formatTodayLabel()}
            <span className="mx-2 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            <span>{canEdit ? "編集可能モード（管理者）" : "閲覧モード"}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800/80"
            role="tablist"
            aria-label="表示ロール切替"
          >
            {roleTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={roleView === tab.key}
                onClick={() => setRoleView(tab.key)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  roleView === tab.key
                    ? "bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-slate-100"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => void fetchDashboardData()}
            className="h-9 w-9 shrink-0 border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            title="データを再読み込み"
            aria-label="データを再読み込み"
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* --- クイック操作バー --- */}
      <nav aria-label="よく使う画面" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {QUICK_LINKS.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="group flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-700/70 dark:hover:bg-blue-950/40 dark:hover:text-blue-200"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Icon className="h-4 w-4 shrink-0 text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400" />
                <span className="truncate whitespace-nowrap">{item.label}</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600 dark:text-slate-600 dark:group-hover:text-blue-400" />
            </Link>
          );
        })}
      </nav>

      {/* --- 接続エラー・未設定バナー（DBエラー時のみ強調表示） --- */}
      {connectionError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {isUnconfigured ? "データベース未接続（閲覧専用）" : "データの取得に失敗しました"}
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-200/90 mt-0.5 leading-relaxed">
                {connectionError}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchDashboardData()}
            className="shrink-0 bg-white border-amber-300 text-amber-900 hover:bg-amber-100 dark:bg-slate-900 dark:border-amber-700 dark:text-amber-100 dark:hover:bg-amber-900/50 font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> 再読み込み
          </Button>
        </div>
      )}

      {/* --- KPIサマリー（4カラム） --- */}
      <section aria-label="本日の状況サマリー" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link
          href="/inventory"
          className="group block rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>原料在庫アラート</span>
            <AlertCircle
              className={`h-4 w-4 shrink-0 ${
                alerts.total > 0 ? "text-red-600 dark:text-red-400" : "text-slate-400"
              }`}
            />
          </div>
          <div
            className={`mt-2.5 text-3xl font-bold tabular-nums tracking-tight ${
              alerts.total > 0
                ? "text-red-700 dark:text-red-300"
                : "text-slate-900 dark:text-slate-100"
            }`}
          >
            {alerts.total}
            <span className="ml-1 text-sm font-medium text-slate-500 dark:text-slate-400">件</span>
          </div>
          <p
            className={`mt-1.5 text-xs font-medium truncate ${
              alerts.total > 0
                ? "text-red-700 dark:text-red-300"
                : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {isUnconfigured
              ? "接続後に集計されます"
              : alerts.total > 0
                ? `不足 ${alerts.shortages.length} 件 / 注意 ${alerts.warnings.length} 件`
                : "適正水準です"}
          </p>
        </Link>

        <Link
          href="/haccp"
          className="group block rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>本日のHACCP記録</span>
            <ClipboardCheck
              className={`h-4 w-4 shrink-0 ${
                isUnconfigured
                  ? "text-slate-400"
                  : missingHaccp.length > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-emerald-600 dark:text-emerald-400"
              }`}
            />
          </div>
          <div
            className={`mt-2.5 text-3xl font-bold tabular-nums tracking-tight ${
              isUnconfigured
                ? "text-slate-900 dark:text-slate-100"
                : missingHaccp.length > 0
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {missingHaccp.length}
            <span className="ml-1 text-sm font-medium text-slate-500 dark:text-slate-400">件 未入力</span>
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
            {isUnconfigured
              ? "接続後に確認できます"
              : missingHaccp.length > 0
                ? missingHaccp.join("・")
                : "本日の記録は完了しています"}
          </p>
        </Link>

        <Link
          href="/production"
          className="group block rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>本日の製造予定</span>
            <Package className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-2.5 text-3xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-slate-100">
            {todayProd.totalCs}
            <span className="ml-1 text-sm font-medium text-slate-500 dark:text-slate-400">c/s</span>
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 truncate" title={todayProd.detail}>
            {todayProd.detail}
          </p>
        </Link>

        <Link
          href="/shipments"
          className="group block rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>本日の出荷予定</span>
            <Truck className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
          </div>
          <div className="mt-2.5 text-3xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-slate-100">
            {todayShip.totalCs}
            <span className="ml-1 text-sm font-medium text-slate-500 dark:text-slate-400">c/s</span>
          </div>
          <p className="mt-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 truncate" title={todayShip.detail}>
            {todayShip.detail}
          </p>
        </Link>
      </section>

      {/* --- メイン領域（2カラム） --- */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {hasLeftColumn && (
          <div className={`space-y-6 ${hasRightColumn ? "lg:col-span-7" : "lg:col-span-12"}`}>
            {showMissingQuality && (
              <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <ShieldAlert
                      className={`h-4 w-4 shrink-0 ${
                        missingQualityLots.length > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                    />
                    製造完了 Lot の記録確認（直近30日）
                  </h2>
                  <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {missingQualityLots.length} 件
                  </span>
                </div>

                {missingQualityLots.length > 0 ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                    {missingQualityLots.map((item) => (
                      <div
                        key={item.lotCode}
                        className="px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Link
                              href={`/traceability?lot=${encodeURIComponent(item.lotCode)}`}
                              className="font-mono text-sm font-semibold text-blue-700 hover:underline dark:text-blue-400"
                            >
                              {item.lotCode}
                            </Link>
                            <span className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                              {item.productName}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            製造日: {formatJaDate(item.productionDate)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium shrink-0">
                          {item.missingSensory && (
                            <Link
                              href="/sensory-tests"
                              className="text-amber-700 hover:underline dark:text-amber-300"
                            >
                              官能検査 未入力
                            </Link>
                          )}
                          {item.missingKeepSample && (
                            <Link
                              href="/keep-samples"
                              className="text-orange-700 hover:underline dark:text-orange-300"
                            >
                              サンプル 未登録
                            </Link>
                          )}
                          {item.missingFujiCsv && (
                            <Link
                              href="/fuji-steamy"
                              className="text-red-700 hover:underline dark:text-red-300"
                            >
                              加熱CSV 未取込
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    {isUnconfigured
                      ? "データベース接続後に未入力Lotのチェック結果が表示されます。"
                      : "直近30日の完了Lotに、記録漏れは見当たりません。"}
                  </div>
                )}
              </section>
            )}

            {showOrders && (
              <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Calendar className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                    進行中・出荷予定の受注
                  </h2>
                  <Link
                    href="/orders"
                    className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
                  >
                    受注一覧へ
                  </Link>
                </div>

                {ongoingGroups.length > 0 ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ongoingGroups.map((group) => (
                      <div
                        key={group.groupId}
                        className="px-5 py-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              <span className="font-mono">{group.groupId.slice(-6)}</span>
                              {group.customerOrderNo && (
                                <>
                                  <span className="mx-1.5" aria-hidden="true">·</span>
                                  <span>発注No: {group.customerOrderNo}</span>
                                </>
                              )}
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span className={group.status === "in_production" ? "text-blue-700 dark:text-blue-300 font-semibold" : "text-amber-700 dark:text-amber-300 font-semibold"}>
                                {group.status === "in_production" ? "製造中あり" : "引当待ち"}
                              </span>
                            </p>
                            <h3
                              className="text-base font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5"
                              title={group.customerName}
                            >
                              {group.customerName}
                            </h3>
                          </div>

                          <div className="flex sm:flex-col items-baseline sm:items-end justify-between gap-1 shrink-0 tabular-nums">
                            <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                              {group.totalQuantityCs}
                              <span className="ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">c/s</span>
                            </div>
                            <div className="text-xs text-right">
                              <span
                                className={`font-semibold ${
                                  group.isLate
                                    ? "text-red-700 dark:text-red-300"
                                    : "text-slate-700 dark:text-slate-300"
                                }`}
                              >
                                出荷予定: {formatJaDate(group.plannedShipDate)}
                                {group.isLate && "（超過）"}
                              </span>
                              <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                              <span className="text-slate-500 dark:text-slate-400">
                                納期: {formatJaDate(group.desiredShipDate)}
                              </span>
                            </div>
                            {group.shipWarning && !group.isLate && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                <AlertTriangle className="h-3.5 w-3.5" /> 納期遅延リスクあり
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <Clock className="h-3.5 w-3.5 text-slate-400" /> 製造進捗
                            </span>
                            {group.totalProgress === 100 ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" /> 完成済
                              </span>
                            ) : (
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {group.totalCompletedCs} / {group.totalQuantityCs} c/s（{group.totalProgress}%）
                              </span>
                            )}
                          </div>
                          <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                group.totalProgress === 100 ? "bg-emerald-600" : "bg-blue-600"
                              }`}
                              style={{ width: `${group.totalProgress}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    {isUnconfigured
                      ? "データベース接続後に進行中の受注が表示されます。"
                      : "現在進行中の受注はありません。"}
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {hasRightColumn && (
          <div className={`space-y-6 ${hasLeftColumn ? "lg:col-span-5" : "lg:col-span-12"}`}>
            {showForecast && (
              <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <AlertTriangle
                      className={`h-4 w-4 shrink-0 ${
                        forecastShortages.length > 0
                          ? "text-red-600 dark:text-red-400"
                          : "text-slate-400"
                      }`}
                    />
                    原材料の不足予測（14日以内）
                  </h2>
                  <Link
                    href="/arrivals"
                    className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
                  >
                    入荷管理へ
                  </Link>
                </div>

                {forecastError ? (
                  <div className="px-5 py-5 text-sm text-slate-600 dark:text-slate-300">
                    {forecastError}
                  </div>
                ) : forecastShortages.length > 0 ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {forecastShortages.map((item) => (
                      <div
                        key={item.itemId}
                        className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                            {item.itemName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {formatJaDate(item.shortageDate)} に安全在庫割れ見込み
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="text-sm font-bold text-red-700 dark:text-red-300">
                            予測 {item.projectedQty.toLocaleString(undefined, { maximumFractionDigits: 2 })} {item.unit}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            不足 {item.shortageQty.toLocaleString(undefined, { maximumFractionDigits: 2 })} {item.unit}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    今後14日以内に安全在庫を下回る原材料はありません。
                  </div>
                )}
              </section>
            )}

            {showSamples && (
              <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Trash2
                      className={`h-4 w-4 shrink-0 ${
                        expiredSamples.length > 0
                          ? "text-red-600 dark:text-red-400"
                          : "text-slate-400"
                      }`}
                    />
                    廃棄対象のキープサンプル
                  </h2>
                  <Link
                    href="/keep-samples"
                    className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
                  >
                    サンプル一覧へ
                  </Link>
                </div>

                {expiredSamples.length > 0 ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                    {expiredSamples.map((sample) => (
                      <div
                        key={sample.management_no}
                        className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                            {sample.products?.name || "製品"}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            <span className="font-mono">{sample.management_no}</span>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>期限 {formatJaDate(sample.expiry_date)}</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <span className="text-sm font-bold text-red-700 dark:text-red-300">
                            残 {sample.saved_quantity - sample.used_quantity} 個
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400">
                    {isUnconfigured
                      ? "データベース接続後に期限切れサンプルが表示されます。"
                      : "廃棄期限を過ぎたサンプルはありません。"}
                  </div>
                )}
              </section>
            )}

            {showExpiring && (
              <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Clock
                      className={`h-4 w-4 shrink-0 ${
                        expiringProducts.length > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-slate-400"
                      }`}
                    />
                    賞味期限間近（3ヶ月以内）
                  </h2>
                  <Link
                    href="/inventory"
                    className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
                  >
                    在庫一覧へ
                  </Link>
                </div>

                {expiringProducts.length > 0 ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
                    {expiringProducts.map((product) => {
                      const unitPerCs = product.products?.unit_per_cs || 24;
                      const cs = Math.floor(product.total_pieces / unitPerCs);
                      const p = Math.floor((product.total_pieces % unitPerCs) / 2);
                      return (
                        <div
                          key={product.lot_code}
                          className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                              {product.products?.name || "製品"}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                              <span className="font-mono">{product.lot_code}</span>
                              <span className="mx-1.5" aria-hidden="true">·</span>
                              <span>期限 {formatJaDate(product.expiry_date)}</span>
                            </div>
                          </div>
                          <div className="shrink-0 text-right tabular-nums text-sm font-bold text-amber-800 dark:text-amber-300">
                            {cs > 0 && <span>{cs} c/s</span>}
                            {p > 0 && <span className={cs > 0 ? "ml-1.5" : ""}>{p} p</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="px-5 py-6 text-sm text-slate-500 dark:text-slate-400">
                    {isUnconfigured
                      ? "データベース接続後に期限間近在庫が表示されます。"
                      : "賞味期限が近い製品在庫はありません。"}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}