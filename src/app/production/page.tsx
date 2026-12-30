"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CalendarDays, Factory, Loader2, Lock, Plus } from "lucide-react";
import { calculateExpiryDate, generateLotNumber } from "@/lib/lot-generator";
import { useAuth } from "@/contexts/AuthContext";
import { addDaysYMD, getMonthRange, getTodayString } from "@/lib/date-utils";
import {
  calculateMaterialVarianceAdjustments,
  computeMaterialDelta,
  pcsToDisplay,
  roundQuantity,
  type MaterialVarianceBomItem,
  type MaterialVarianceRow,
} from "@/lib/bom-calculator";
import {
  cancelProductionPlanTx,
  completeProductionPlanTx,
  startProductionPlanTx,
  type MaterialAdjustmentInput,
} from "@/lib/erp-transactions";
import { validatePositiveNumber, validateProductionCompletionInput } from "@/lib/validation";
import { PlanCreatePanel } from "@/components/production/PlanCreatePanel";
import { ProductionCalendarView } from "@/components/production/ProductionCalendarView";
import { ProductionDialogs } from "@/components/production/ProductionDialogs";
import type {
  ProductionEvent,
  ProductionOrder,
  ProductionPlan,
  ProductionProduct,
} from "@/components/production/types";

type ProductionPlanOrder = { order_id: string; planned_units: number };
type OrderWithPlans = Omit<ProductionOrder, "plannedPieces" | "remainPieces">;
type CalendarNoteRow = { note_content: string };

export default function ProductionPage() {
  const { canEdit } = useAuth();
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [plans, setPlans] = useState<ProductionPlan[]>([]);
  const [products, setProducts] = useState<ProductionProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [multiOrderSelection, setMultiOrderSelection] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);

  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [calendarPlans, setCalendarPlans] = useState<ProductionPlan[]>([]);
  const [calendarOrders, setCalendarOrders] = useState<ProductionOrder[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<ProductionEvent[]>([]);

  const [selectedOrder, setSelectedOrder] = useState<ProductionOrder | null>(null);
  const [isStockProduction, setIsStockProduction] = useState(false);
  const [stockProductId, setStockProductId] = useState("");

  const [planDate, setPlanDate] = useState(getTodayString);
  const [planKg, setPlanKg] = useState<number | "">("");
  const [planNotes, setPlanNotes] = useState("");
  const [calculatedLot, setCalculatedLot] = useState("");
  const [isLotEdited, setIsLotEdited] = useState(false);
  const [calculatedExpiry, setCalculatedExpiry] = useState("");
  const [calculatedCs, setCalculatedCs] = useState(0);

  const [editingPlan, setEditingPlan] = useState<ProductionPlan | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editKg, setEditKg] = useState<number | "">("");
  const [editLot, setEditLot] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);

  const [completionModalOpen, setCompletionModalOpen] = useState(false);
  const [actualCs, setActualCs] = useState<number | "">("");
  const [actualPiece, setActualPiece] = useState<number | "">("");
  const [materialBoms, setMaterialBoms] = useState<MaterialVarianceBomItem[]>([]);
  const [materialBomLoading, setMaterialBomLoading] = useState(false);
  const [materialBomError, setMaterialBomError] = useState("");
  const [autoAdjustMaterials, setAutoAdjustMaterials] = useState(true);
  const [materialActualOverrides, setMaterialActualOverrides] = useState<Record<string, string>>(
    {},
  );

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<ProductionEvent | null>(null);
  const [eventDate, setEventDate] = useState("");
  const [eventTitle, setEventTitle] = useState("");
  const [eventNotes, setEventNotes] = useState("");

  const [ordersModalOpen, setOrdersModalOpen] = useState(false);
  const [ordersModalDate, setOrdersModalDate] = useState("");

  const [monthlyNote, setMonthlyNote] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);

  const selectedOrders = orders.filter((order) => selectedOrderIds.includes(order.id));
  const selectedOrderRemainingPieces = selectedOrders.reduce(
    (sum, order) => sum + order.remainPieces,
    0,
  );

  const resetInputForNextDay = useCallback((order: ProductionOrder, currentDateStr: string) => {
    setPlanDate(addDaysYMD(currentDateStr || getTodayString(), 1));
    const unitPerKg = order.products?.unit_per_kg || 10;
    const requiredKg = Math.ceil(order.remainPieces / unitPerKg);
    setPlanKg(requiredKg);
    setPlanNotes("");
    setIsLotEdited(false);
  }, []);

  const fetchData = useCallback(
    async (preserveSelectedId?: string, currentPlanDate?: string) => {
      setLoading(true);
      if (!isSupabaseConfigured) {
        setOrders([]);
        setPlans([]);
        setProducts([]);
        setLoading(false);
        return;
      }
      try {
      const [
        { data: oData, error: oError },
        { data: linkData, error: linkError },
        { data: pData, error: pError },
        { data: prData, error: prError },
      ] = await Promise.all([
        supabase
          .from("orders")
          .select("*, customers(name), products(name, variant_name, unit_per_kg, unit_per_cs)")
          .in("status", ["received", "in_production"])
          .order("planned_ship_date", { ascending: true }),
        supabase.from("production_plan_orders").select("order_id, planned_units"),
        supabase
          .from("production_plans")
          .select(
            "*, products(name, variant_name, unit_per_kg, unit_per_cs), production_plan_orders(order_id, planned_units)",
          )
          .order("production_date", { ascending: false })
          .limit(30),
        supabase.from("products").select("*"),
      ]);

      const dataError = oError || linkError || pError || prError;
      if (dataError) {
        alert(
          `製造データの取得に失敗しました: ${dataError.message}\n複数受注製造を利用するには、supabase/migrations のSQLを適用してください。`,
        );
        setLoading(false);
        return;
      }

      const plannedPiecesByOrder = new Map<string, number>();
      (linkData as ProductionPlanOrder[] | null)?.forEach((link) => {
        plannedPiecesByOrder.set(
          link.order_id,
          (plannedPiecesByOrder.get(link.order_id) || 0) + Number(link.planned_units || 0),
        );
      });

      const processedOrders =
        (oData as OrderWithPlans[] | null)
          ?.map((o) => {
            const plannedPieces = plannedPiecesByOrder.get(o.id) || 0;
            const remainPieces = o.quantity - plannedPieces;
            return { ...o, plannedPieces, remainPieces };
          })
          .filter((o) => o.remainPieces > 0) || [];

      setOrders(processedOrders);
      if (pData) setPlans(pData as ProductionPlan[]);
      if (prData) setProducts(prData as ProductionProduct[]);

      if (preserveSelectedId) {
        const stillRemainingOrder = processedOrders.find((o) => o.id === preserveSelectedId);
        if (stillRemainingOrder) {
          setSelectedOrder(stillRemainingOrder);
          resetInputForNextDay(stillRemainingOrder, currentPlanDate || getTodayString());
        } else {
          setSelectedOrder(null);
          setIsStockProduction(false);
        }
      }
      } catch (error) {
        console.error("Production fetch error:", error);
      } finally {
        setLoading(false);
      }
    },
    [resetInputForNextDay],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchData]);

  const fetchCalendarPlans = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setCalendarPlans([]);
      setCalendarOrders([]);
      setCalendarEvents([]);
      setMonthlyNote("");
      return;
    }
    const { startDate, endDate, monthStr } = getMonthRange(calendarMonth);

    const [{ data: pData }, { data: oData }, { data: eData }, { data: noteData }] =
      await Promise.all([
        supabase
          .from("production_plans")
          .select(
            "*, products(name, variant_name, unit_per_kg, unit_per_cs), production_plan_orders(order_id, planned_units)",
          )
          .gte("production_date", startDate)
          .lte("production_date", endDate)
          .order("production_date", { ascending: true }),
        supabase
          .from("orders")
          .select("*, customers(name), products(name, variant_name, unit_per_cs)")
          .gte("planned_ship_date", startDate)
          .lte("planned_ship_date", endDate)
          .order("planned_ship_date", { ascending: true }),
        supabase
          .from("events")
          .select("*")
          .gte("event_date", startDate)
          .lte("event_date", endDate)
          .order("event_date", { ascending: true }),
        supabase
          .from("calendar_notes")
          .select("note_content")
          .eq("month_str", monthStr)
          .maybeSingle(),
      ]);

    if (pData) setCalendarPlans(pData as ProductionPlan[]);
    if (oData) setCalendarOrders(oData as ProductionOrder[]);
    if (eData) setCalendarEvents(eData as ProductionEvent[]);
    setMonthlyNote(noteData ? (noteData as CalendarNoteRow).note_content : "");
  }, [calendarMonth]);

  useEffect(() => {
    if (viewMode === "calendar") {
      const timer = window.setTimeout(() => {
        void fetchCalendarPlans();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [fetchCalendarPlans, viewMode]);

  const handleSaveMonthlyNote = async () => {
    setIsSavingNote(true);
    const { month, monthStr } = getMonthRange(calendarMonth);
    try {
      await supabase.from("calendar_notes").upsert(
        {
          month_str: monthStr,
          note_content: monthlyNote,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "month_str" },
      );
      alert(`${month}月の備考を保存しました。`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("エラー: " + message);
    } finally {
      setIsSavingNote(false);
    }
  };

  useEffect(() => {
    const pId = isStockProduction ? stockProductId : selectedOrder?.product_id;
    const targetProduct = isStockProduction
      ? products.find((p) => p.id === stockProductId)
      : selectedOrder?.products;

    const timer = window.setTimeout(() => {
      if (pId && targetProduct && planDate && planKg && Number(planKg) > 0) {
        setCalculatedExpiry(calculateExpiryDate(planDate));
        const pcs = Number(planKg) * targetProduct.unit_per_kg;
        setCalculatedCs(Math.floor(pcs / (targetProduct.unit_per_cs || 24)));
        if (!isLotEdited) {
          setCalculatedLot(generateLotNumber(planDate, pId, 1));
        }
      } else {
        if (!isLotEdited) setCalculatedLot("");
        setCalculatedExpiry("");
        setCalculatedCs(0);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedOrder, planDate, planKg, isStockProduction, stockProductId, products, isLotEdited]);

  const handleSelectOrder = (order: ProductionOrder) => {
    setMultiOrderSelection(false);
    setSelectedOrderIds([order.id]);
    setIsStockProduction(false);
    setStockProductId("");
    setSelectedOrder(order);
    setPlanDate(getTodayString());
    const unitPerKg = order.products?.unit_per_kg || 10;
    const requiredKg = Math.ceil(order.remainPieces / unitPerKg);
    setPlanKg(requiredKg);
    setPlanNotes("");
    setIsLotEdited(false);
  };

  const handleToggleOrder = (order: ProductionOrder) => {
    const alreadySelected = selectedOrderIds.includes(order.id);
    if (
      !alreadySelected &&
      selectedOrders.length > 0 &&
      selectedOrders[0].product_id !== order.product_id
    ) {
      alert("製品が異なる受注は同じ製造計画にまとめられません。");
      return;
    }

    const nextIds = alreadySelected
      ? selectedOrderIds.filter((id) => id !== order.id)
      : [...selectedOrderIds, order.id];
    const nextOrders = orders.filter((item) => nextIds.includes(item.id));
    setSelectedOrderIds(nextIds);
    setSelectedOrder(nextOrders[0] || null);
    setIsStockProduction(false);
    setStockProductId("");
    setPlanDate(getTodayString());
    setPlanNotes("");
    setIsLotEdited(false);
    if (nextOrders.length > 0) {
      const unitPerKg = nextOrders[0].products?.unit_per_kg || 10;
      const remainingPieces = nextOrders.reduce((sum, item) => sum + item.remainPieces, 0);
      setPlanKg(roundQuantity(remainingPieces / unitPerKg, 2));
    } else {
      setPlanKg("");
    }
  };

  const handleToggleMultiOrderSelection = () => {
    setMultiOrderSelection((enabled) => !enabled);
    setSelectedOrder(null);
    setSelectedOrderIds([]);
    setIsStockProduction(false);
    setPlanKg("");
    setPlanNotes("");
    setIsLotEdited(false);
  };

  const handleSelectStockProduction = () => {
    setSelectedOrder(null);
    setSelectedOrderIds([]);
    setMultiOrderSelection(false);
    setIsStockProduction(true);
    setPlanDate(getTodayString());
    setPlanKg("");
    setPlanNotes("");
    setStockProductId("");
    setIsLotEdited(false);
  };

  const handleSavePlan = async () => {
    if (isProcessing) return;
    const pId = isStockProduction ? stockProductId : selectedOrder?.product_id;
    const targetProduct = isStockProduction
      ? products.find((p) => p.id === stockProductId)
      : selectedOrder?.products;

    const kgRes = validatePositiveNumber(planKg, "製造量(kg)");
    if (!kgRes.ok) {
      alert(kgRes.error);
      return;
    }
    if (!pId || !targetProduct || !planDate || !calculatedLot.trim()) {
      alert("製品・製造日・Lot番号を入力してください。");
      return;
    }
    if (!isStockProduction && selectedOrders.length === 0) {
      alert("製造対象の受注を選択してください。");
      return;
    }

    setIsProcessing(true);
    try {
      const dateStr = planDate.replace(/-/g, "");
      const random3 = Math.floor(Math.random() * 1000)
        .toString()
        .padStart(3, "0");
      const plannedUnits = Math.round(kgRes.data * targetProduct.unit_per_kg);
      const newPlan = {
        id: `PLN-${dateStr}-${random3}`,
        order_id: isStockProduction ? null : selectedOrder?.id,
        product_id: pId,
        production_date: planDate,
        production_kg: kgRes.data,
        planned_units: plannedUnits,
        planned_cs: calculatedCs,
        lot_code: calculatedLot.trim(),
        expiry_date: calculatedExpiry,
        status: "planned",
        notes: planNotes,
      };

      const { error } = await supabase.from("production_plans").insert(newPlan);
      if (error) throw error;

      if (!isStockProduction) {
        let remainingUnits = plannedUnits;
        const allocations = selectedOrders.flatMap((order) => {
          const allocatedUnits = Math.min(remainingUnits, order.remainPieces);
          remainingUnits -= allocatedUnits;
          return allocatedUnits > 0
            ? [
                {
                  production_plan_id: newPlan.id,
                  order_id: order.id,
                  planned_units: allocatedUnits,
                },
              ]
            : [];
        });
        const { error: allocationError } = await supabase
          .from("production_plan_orders")
          .insert(allocations);
        if (allocationError) {
          await supabase.from("production_plans").delete().eq("id", newPlan.id);
          throw allocationError;
        }

        const receivedOrderIds = selectedOrders
          .filter((order) => order.status === "received")
          .map((order) => order.id);
        if (receivedOrderIds.length > 0) {
          const { error: statusError } = await supabase
            .from("orders")
            .update({ status: "in_production" })
            .in("id", receivedOrderIds);
          if (statusError) {
            await supabase.from("production_plans").delete().eq("id", newPlan.id);
            throw statusError;
          }
        }
      }

      alert(
        isStockProduction
          ? "在庫品としての製造計画を登録しました！"
          : `${selectedOrders.length}件の受注をまとめた製造計画を登録しました！`,
      );
      if (multiOrderSelection || isStockProduction) {
        setSelectedOrder(null);
        setSelectedOrderIds([]);
        if (isStockProduction) {
          setPlanKg("");
          setPlanNotes("");
          setIsLotEdited(false);
        }
      }
      await fetchData(
        !multiOrderSelection && !isStockProduction ? selectedOrder?.id : undefined,
        planDate,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("計画登録に失敗しました: " + message);
    } finally {
      setIsProcessing(false);
    }
  };

  const openEditDialog = (e: React.MouseEvent, plan: ProductionPlan) => {
    e.stopPropagation();
    setEditingPlan(plan);
    setEditDate(plan.production_date);
    setEditKg(plan.production_kg);
    setEditLot(plan.lot_code);
    setEditNotes(plan.notes || "");
  };

  const openOrdersModal = (e: React.MouseEvent, dateStr: string) => {
    e.stopPropagation();
    setOrdersModalDate(dateStr);
    setOrdersModalOpen(true);
  };

  const handleUpdatePlan = async () => {
    if (isProcessing || !editingPlan) return;
    const kgRes = validatePositiveNumber(editKg, "製造量(kg)");
    if (!kgRes.ok) {
      alert(kgRes.error);
      return;
    }
    if (!editDate || !editLot.trim()) {
      alert("必須項目が入力されていません。");
      return;
    }
    setIsProcessing(true);
    try {
      const unitPerKg = editingPlan.products?.unit_per_kg || 10;
      const unitPerCs = editingPlan.products?.unit_per_cs || 24;
      const pcs = Math.round(kgRes.data * unitPerKg);
      const newCs = Math.floor(pcs / unitPerCs);
      const newExpiry = calculateExpiryDate(editDate);

      const updates = {
        production_date: editDate,
        production_kg: kgRes.data,
        planned_cs: newCs,
        planned_units: pcs,
        lot_code: editLot.trim(),
        expiry_date: newExpiry,
        notes: editNotes,
      };
      const { error } = await supabase
        .from("production_plans")
        .update(updates)
        .eq("id", editingPlan.id);

      if (error) throw error;
      setEditingPlan(null);
      if (viewMode === "calendar") await fetchCalendarPlans();
      await fetchData();
      alert("計画を更新しました。");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("更新失敗: " + message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUpdateCompletedLot = async () => {
    if (isProcessing || !editingPlan || editingPlan.status !== "completed" || !canEdit) return;
    alert(
      "完了済みLot番号の直接上書き・一括書換えは禁止されています。\n確定済み実績・Lotの訂正は、DB側の再認証・影響プレビューdigest・期限・一回性検証および追記型訂正記録が整備されるまで保留中です。",
    );
  };

  const handleDeletePlan = async () => {
    if (isProcessing || !editingPlan) return;
    if (editingPlan.status !== "planned") {
      alert(
        "製造中・完了済みの計画は通常取消（削除）できません。\n原材料の自動返却や製品在庫の自動減算は禁止されています。特別取消・緊急解除はDB側の検証機構が未実装のため保留中です。",
      );
      return;
    }

    const confirmMsg = "この未開始の製造計画を通常取消（削除）しますか？";
    if (!confirm(confirmMsg)) return;
    setIsProcessing(true);
    try {
      await cancelProductionPlanTx(editingPlan);
      setEditingPlan(null);
      if (viewMode === "calendar") await fetchCalendarPlans();
      await fetchData();
      alert("未開始の製造計画を通常取消しました。");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("取消処理中にエラーが発生しました: " + message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleStartProduction = async () => {
    if (isProcessing || !editingPlan) return;
    if (editingPlan.status !== "planned") {
      alert("この計画はすでに製造開始されています！");
      return;
    }
    if (!confirm("製造を開始しますか？\n（BOMに基づいて原材料・資材の在庫が引き落とされます）")) {
      return;
    }
    setIsProcessing(true);
    try {
      await startProductionPlanTx(editingPlan);
      setEditingPlan(null);
      if (viewMode === "calendar") await fetchCalendarPlans();
      await fetchData();
      alert("製造を開始し、資材の在庫を減算しました。");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "エラーが発生しました。";
      alert(message);
    } finally {
      setIsProcessing(false);
    }
  };

  const materialVarianceRows = useMemo<MaterialVarianceRow[]>(() => {
    if (!editingPlan || materialBoms.length === 0) return [];
    const unitPerCs = editingPlan.products?.unit_per_cs || 24;
    const base = calculateMaterialVarianceAdjustments({
      plannedCs: editingPlan.planned_cs,
      actualCs: actualCs === "" ? 0 : Number(actualCs),
      actualPiece: actualPiece === "" ? 0 : Number(actualPiece),
      unitPerCs,
      boms: materialBoms,
    });
    return base.rows.map((row) => {
      const overrideRaw = materialActualOverrides[row.itemId];
      if (overrideRaw === undefined || overrideRaw.trim() === "") return row;
      const parsed = Number(overrideRaw);
      if (!Number.isFinite(parsed) || parsed < 0) return row;
      const actualQty =
        row.itemType === "material" ? Math.round(parsed) : roundQuantity(parsed, 4);
      return {
        ...row,
        actualQty,
        deltaQty: computeMaterialDelta(row.plannedQty, actualQty),
      };
    });
  }, [editingPlan, materialBoms, actualCs, actualPiece, materialActualOverrides]);

  const openCompletionModal = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!editingPlan) return;
    if (editingPlan.status === "completed") {
      alert("すでに完了処理されています。");
      return;
    }
    const unitPerCs = editingPlan.products?.unit_per_cs || 24;
    const defaultPcs = editingPlan.planned_units || editingPlan.planned_cs * unitPerCs;
    const { cs, p } = pcsToDisplay(defaultPcs, unitPerCs);
    setActualCs(cs);
    setActualPiece(p);
    setMaterialActualOverrides({});
    setAutoAdjustMaterials(true);
    setMaterialBoms([]);
    setMaterialBomError("");
    setCompletionModalOpen(true);

    if (!isSupabaseConfigured) {
      setMaterialBomLoading(false);
      return;
    }

    const targetProductId = editingPlan.product_id;
    setMaterialBomLoading(true);
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("bom")
          .select("item_id, usage_rate, basis_type, items(name, item_type, unit)")
          .eq("product_id", targetProductId);
        if (error) throw error;
        const normalized: MaterialVarianceBomItem[] = (data ?? []).map((row) => {
          const itemObj = Array.isArray(row.items) ? row.items[0] : row.items;
          return {
            item_id: String(row.item_id ?? ""),
            usage_rate: Number(row.usage_rate) || 0,
            basis_type: String(row.basis_type ?? ""),
            item_name: itemObj?.name ? String(itemObj.name) : String(row.item_id ?? ""),
            item_type: itemObj?.item_type === "material" ? "material" : "raw_material",
            unit: itemObj?.unit ? String(itemObj.unit) : "",
          };
        });
        setMaterialBoms(normalized);
      } catch (err) {
        console.error("Material BOM fetch error:", err);
        setMaterialBomError(
          "資材BOMの取得に失敗しました。今回は自動調整なしで完了するか、再読み込みしてお試しください。",
        );
      } finally {
        setMaterialBomLoading(false);
      }
    })();
  };

  const handleCompleteProductionWithActuals = async () => {
    if (isProcessing || !editingPlan) return;
    if (editingPlan.status === "completed") {
      alert("この計画はすでに完了済みです。");
      return;
    }
    const unitPerCs = editingPlan.products?.unit_per_cs || 24;
    const validated = validateProductionCompletionInput({
      actualCs,
      actualPiece,
      unitPerCs,
      productId: editingPlan.product_id || "",
    });
    if (!validated.ok) {
      alert(validated.error);
      return;
    }

    let materialAdjustments: MaterialAdjustmentInput[] = [];
    if (autoAdjustMaterials && !materialBomError && materialVarianceRows.length > 0) {
      for (const row of materialVarianceRows) {
        const overrideRaw = materialActualOverrides[row.itemId];
        if (overrideRaw !== undefined && overrideRaw.trim() !== "") {
          const parsed = Number(overrideRaw);
          if (!Number.isFinite(parsed) || parsed < 0) {
            alert(`「${row.itemName}」の実績消費量には0以上の数値を入力してください。`);
            return;
          }
        }
      }
      const actualLabel =
        validated.data.actualPiece > 0
          ? `${validated.data.actualCs}c/s+${validated.data.actualPiece}p`
          : `${validated.data.actualCs}c/s`;
      materialAdjustments = materialVarianceRows
        .filter((row) => row.deltaQty !== 0)
        .map((row) => ({
          item_id: row.itemId,
          planned_qty: row.plannedQty,
          actual_qty: row.actualQty,
          delta_qty: row.deltaQty,
          reason: `製造実績差分の資材調整 (Lot: ${editingPlan.lot_code}, 計画${editingPlan.planned_cs}c/s→実績${actualLabel})`,
        }));
    }

    setIsProcessing(true);
    try {
      const { keepQuantityPacks, adjustedMaterialCount } = await completeProductionPlanTx({
        planId: editingPlan.id,
        productId: editingPlan.product_id,
        lotCode: editingPlan.lot_code,
        productionDate: editingPlan.production_date,
        expiryDate: editingPlan.expiry_date,
        unitPerCs,
        actualCs: validated.data.actualCs,
        actualPiece: validated.data.actualPiece,
        materialAdjustments,
      });

      setCompletionModalOpen(false);
      setEditingPlan(null);
      if (viewMode === "calendar") await fetchCalendarPlans();
      await fetchData();
      const materialMsg =
        adjustedMaterialCount > 0
          ? `\n資材 ${adjustedMaterialCount}品目 の在庫差分を調整しました。`
          : "";
      alert(
        `製造完了！\nキープサンプルを ${keepQuantityPacks}パック 自動登録し、\n残りの実績を製品在庫に追加しました。${materialMsg}`,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("処理中にエラーが発生しました: " + message);
    } finally {
      setIsProcessing(false);
    }
  };

  const openEventDialog = (e: React.MouseEvent, ev?: ProductionEvent, dateStr?: string) => {
    e.stopPropagation();
    if (ev) {
      setEditingEvent(ev);
      setEventDate(ev.event_date);
      setEventTitle(ev.title);
      setEventNotes(ev.notes || "");
    } else {
      setEditingEvent(null);
      setEventDate(dateStr || getTodayString());
      setEventTitle("");
      setEventNotes("");
    }
    setEventModalOpen(true);
  };

  const handleSaveEvent = async () => {
    if (isProcessing) return;
    if (!eventDate || !eventTitle.trim()) {
      alert("日付とタイトルは必須です。");
      return;
    }
    setIsProcessing(true);
    try {
      const eventData = {
        event_date: eventDate,
        title: eventTitle.trim(),
        notes: eventNotes,
      };
      const { error } = editingEvent
        ? await supabase.from("events").update(eventData).eq("id", editingEvent.id)
        : await supabase.from("events").insert(eventData);
      if (error) throw error;
      setEventModalOpen(false);
      await fetchCalendarPlans();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("エラー: " + message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDeleteEvent = async () => {
    if (isProcessing || !editingEvent || !confirm("このイベントを削除しますか？")) return;
    setIsProcessing(true);
    try {
      const { error } = await supabase.from("events").delete().eq("id", editingEvent.id);
      if (error) throw error;
      setEventModalOpen(false);
      await fetchCalendarPlans();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "不明なエラーが発生しました。";
      alert("エラー: " + message);
    } finally {
      setIsProcessing(false);
    }
  };

  if (loading && orders.length === 0 && plans.length === 0) {
    return (
      <div className="flex justify-center items-center h-64">
        <Loader2 className="animate-spin h-8 w-8 text-slate-500" />
      </div>
    );
  }

  return (
    <>
      {viewMode === "calendar" && (
        <ProductionCalendarView
          canEdit={canEdit}
          calendarMonth={calendarMonth}
          setCalendarMonth={setCalendarMonth}
          calendarPlans={calendarPlans}
          calendarOrders={calendarOrders}
          calendarEvents={calendarEvents}
          monthlyNote={monthlyNote}
          setMonthlyNote={setMonthlyNote}
          isSavingNote={isSavingNote}
          onSaveMonthlyNote={() => void handleSaveMonthlyNote()}
          onBackToList={() => setViewMode("list")}
          onOpenEventDialog={openEventDialog}
          onOpenOrdersModal={openOrdersModal}
          onOpenEditDialog={openEditDialog}
        />
      )}

      {viewMode === "list" && (
        <div className="bg-transparent">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-4">
              <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-800">
                <Factory className="h-6 w-6 text-blue-600" /> 製造計画・Lot採番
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
            <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
              {canEdit && (
                <Button
                  onClick={handleSelectStockProduction}
                  className="bg-slate-800 hover:bg-slate-900 text-white font-bold shadow-sm h-12 md:h-10"
                >
                  <Plus className="h-4 w-4 mr-2" /> 在庫品として製造 (見込み生産)
                </Button>
              )}
              <Button
                onClick={() => setViewMode("calendar")}
                variant="outline"
                className="border-blue-300 text-blue-700 hover:bg-blue-50 gap-2 font-bold shadow-sm h-12 md:h-10"
              >
                <CalendarDays className="h-5 w-5" /> スケジュール表を表示
              </Button>
            </div>
          </div>

          <PlanCreatePanel
            canEdit={canEdit}
            orders={orders}
            plans={plans}
            products={products}
            multiOrderSelection={multiOrderSelection}
            selectedOrderIds={selectedOrderIds}
            selectedOrders={selectedOrders}
            selectedOrder={selectedOrder}
            selectedOrderRemainingPieces={selectedOrderRemainingPieces}
            isStockProduction={isStockProduction}
            stockProductId={stockProductId}
            planDate={planDate}
            planKg={planKg}
            planNotes={planNotes}
            calculatedLot={calculatedLot}
            calculatedExpiry={calculatedExpiry}
            calculatedCs={calculatedCs}
            isProcessing={isProcessing}
            onToggleMultiOrderSelection={handleToggleMultiOrderSelection}
            onToggleOrder={handleToggleOrder}
            onSelectOrder={handleSelectOrder}
            onChangeStockProductId={setStockProductId}
            onChangePlanDate={setPlanDate}
            onChangePlanKg={setPlanKg}
            onChangePlanNotes={setPlanNotes}
            onChangeCalculatedLot={(val) => {
              setCalculatedLot(val);
              setIsLotEdited(true);
            }}
            onSavePlan={() => void handleSavePlan()}
            onOpenEditDialog={openEditDialog}
          />
        </div>
      )}

      <ProductionDialogs
        canEdit={canEdit}
        isProcessing={isProcessing}
        eventModalOpen={eventModalOpen}
        setEventModalOpen={setEventModalOpen}
        editingEvent={editingEvent}
        eventDate={eventDate}
        setEventDate={setEventDate}
        eventTitle={eventTitle}
        setEventTitle={setEventTitle}
        eventNotes={eventNotes}
        setEventNotes={setEventNotes}
        onSaveEvent={() => void handleSaveEvent()}
        onDeleteEvent={() => void handleDeleteEvent()}
        editingPlan={editingPlan}
        setEditingPlan={setEditingPlan}
        editDate={editDate}
        setEditDate={setEditDate}
        editKg={editKg}
        setEditKg={setEditKg}
        editLot={editLot}
        setEditLot={setEditLot}
        editNotes={editNotes}
        setEditNotes={setEditNotes}
        onUpdatePlan={() => void handleUpdatePlan()}
        onUpdateCompletedLot={() => void handleUpdateCompletedLot()}
        onDeletePlan={() => void handleDeletePlan()}
        onStartProduction={() => void handleStartProduction()}
        onOpenCompletionModal={openCompletionModal}
        completionModalOpen={completionModalOpen}
        setCompletionModalOpen={setCompletionModalOpen}
        actualCs={actualCs}
        setActualCs={setActualCs}
        actualPiece={actualPiece}
        setActualPiece={setActualPiece}
        onCompleteProduction={() => void handleCompleteProductionWithActuals()}
        materialVarianceRows={materialVarianceRows}
        materialBomLoading={materialBomLoading}
        materialBomError={materialBomError}
        autoAdjustMaterials={autoAdjustMaterials}
        setAutoAdjustMaterials={setAutoAdjustMaterials}
        materialActualOverrides={materialActualOverrides}
        onChangeMaterialActual={(itemId, val) =>
          setMaterialActualOverrides((prev) => ({ ...prev, [itemId]: val }))
        }
        onResetMaterialOverrides={() => setMaterialActualOverrides({})}
        ordersModalOpen={ordersModalOpen}
        setOrdersModalOpen={setOrdersModalOpen}
        ordersModalDate={ordersModalDate}
        calendarOrders={calendarOrders}
      />
    </>
  );
}
