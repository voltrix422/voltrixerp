"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useAuth } from "@/components/auth-provider"
import {
  buildCrmPriceMap,
  CRM_PRICE_TIER_LABELS,
  getCrmProductPrices,
  lookupCrmUnitPrice,
  type CrmProductPrice,
} from "@/lib/crm-product-prices"
import { getOrders, type Order } from "@/lib/orders"
import { getQuotations, type Quotation } from "@/lib/quotations"
import { isBranchPosDoc } from "@/lib/branch-pos"
import { getPosSales, getPosStockProducts, type PosStockProduct } from "@/lib/pos"
import { getBranchTransferHistory, type BranchInventoryTransfer } from "@/lib/branches"
import { BranchPosSaleForm } from "@/components/pos/branch-pos-sale-form"
import { BranchPosDocsList } from "@/components/pos/branch-pos-docs-list"
import { BranchPosStockHistory } from "@/components/pos/branch-pos-stock-history"
import { BranchPosClientsList } from "@/components/pos/branch-pos-clients-list"
import { Loader2, X } from "lucide-react"

type Tab = "orders" | "quotations" | "clients" | "inventory" | "history" | "sales"
type InventoryView = "stock" | "faulty"

export function BranchPosApp() {
  const { user } = useAuth()
  const branchId = user?.branchId!
  const branchName = user?.location || "Branch"
  const userName = user?.name || "POS"

  const [tab, setTab] = useState<Tab>("orders")
  const [inventoryView, setInventoryView] = useState<InventoryView>("stock")
  const [loading, setLoading] = useState(true)
  const [products, setProducts] = useState<PosStockProduct[]>([])
  const [sales, setSales] = useState<Awaited<ReturnType<typeof getPosSales>>>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [quotations, setQuotations] = useState<Quotation[]>([])
  const [priceMap, setPriceMap] = useState<Map<string, CrmProductPrice>>(() => new Map())
  const [transfers, setTransfers] = useState<BranchInventoryTransfer[]>([])
  const [showNewOrder, setShowNewOrder] = useState(false)
  const [showNewQuotation, setShowNewQuotation] = useState(false)

  const branchOrders = useMemo(
    () => orders.filter((o) => isBranchPosDoc(o, branchName, userName, branchId)),
    [orders, branchName, userName, branchId],
  )
  const branchQuotations = useMemo(
    () => quotations.filter((q) => isBranchPosDoc(q, branchName, userName, branchId)),
    [quotations, branchName, userName, branchId],
  )

  const faultyTrailByKey = useMemo(() => {
    const map = new Map<string, { from: string; to: string }>()
    const isFaulty = (t: BranchInventoryTransfer) =>
      String(t.stockKind || "").toLowerCase() === "faulty" ||
      String(t.note || "").toLowerCase().startsWith("faulty")
    const keyOf = (desc: string) => desc.trim().toLowerCase()
    for (const t of transfers) {
      if (!isFaulty(t)) continue
      const key = keyOf(t.productDescription)
      const incoming =
        t.toBranchId === branchId ||
        t.toBranchName === branchName ||
        t.toBranchCode === (user?.location || "")
      const outgoing =
        t.fromBranchId === branchId || t.fromBranchName === branchName
      const cur = map.get(key) || { from: "", to: "" }
      if (incoming && !cur.from) cur.from = `${t.fromBranchName} (${t.fromBranchCode})`
      if (outgoing && !cur.to) cur.to = `${t.toBranchName} (${t.toBranchCode})`
      map.set(key, cur)
    }
    return map
  }, [transfers, branchId, branchName, user?.location])

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [stock, saleRows, prices, orderRows, quotationRows, transferRows] = await Promise.all([
        getPosStockProducts(true, branchId),
        getPosSales(undefined, branchId),
        getCrmProductPrices().catch(() => []),
        getOrders().catch(() => []),
        getQuotations().catch(() => []),
        getBranchTransferHistory(branchId).catch(() => []),
      ])
      setProducts(stock)
      setSales(saleRows)
      setPriceMap(buildCrmPriceMap(prices))
      setOrders(orderRows)
      setQuotations(quotationRows)
      setTransfers(transferRows)
    } finally {
      setLoading(false)
    }
  }, [branchId])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center p-12">
        <Loader2 className="h-8 w-8 animate-spin text-[#1a9f9a]" />
      </div>
    )
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "orders", label: "Orders" },
    { id: "quotations", label: "Quotations" },
    { id: "clients", label: "Clients" },
    { id: "inventory", label: "Inventory" },
    { id: "history", label: "Stock history" },
    { id: "sales", label: "Sales" },
  ]

  function formatPkr(n: number) {
    return `PKR ${n.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`
  }

  return (
    <div className="flex-1 overflow-auto bg-[hsl(var(--muted))]/5">
      <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-4">
        <div className="rounded-lg border bg-[hsl(var(--card))] px-4 py-3">
          <p className="text-base font-bold">{branchName}</p>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            Branch POS — create, deliver, and delete orders here. Stock comes from this branch only; orders stay in POS (not ERP CRM).
          </p>
        </div>

        <div className="flex flex-wrap gap-1 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] rounded-t-lg px-2 pt-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-4 py-2.5 text-sm font-medium relative cursor-pointer rounded-t-md ${
                tab === t.id
                  ? "text-[hsl(var(--foreground))] bg-[hsl(var(--background))] border border-b-0 border-[hsl(var(--border))]"
                  : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "orders" && (
          <BranchPosDocsList
            kind="order"
            orders={branchOrders}
            userName={userName}
            branchId={branchId}
            branchName={branchName}
            onRefresh={() => void loadAll()}
            onNew={() => setShowNewOrder(true)}
          />
        )}

        {tab === "quotations" && (
          <BranchPosDocsList
            kind="quotation"
            quotations={branchQuotations}
            userName={userName}
            onRefresh={() => void loadAll()}
            onNew={() => setShowNewQuotation(true)}
          />
        )}

        {tab === "clients" && (
          <BranchPosClientsList branchName={branchName} userName={userName} />
        )}

        {tab === "inventory" && (
          <div className="rounded-xl border bg-[hsl(var(--card))] overflow-hidden">
            <div className="px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Inventory</p>
                <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
                  Sellable stock and faulty units at this location
                </p>
              </div>
              <div className="inline-flex rounded-full bg-[#e8e8ed] p-0.5 self-start">
                {(
                  [
                    { id: "stock" as const, label: "In stock" },
                    { id: "faulty" as const, label: "Faulty" },
                  ]
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setInventoryView(v.id)}
                    className={`h-7 px-3 rounded-full text-[11px] font-semibold cursor-pointer ${
                      inventoryView === v.id
                        ? "bg-white text-[#1d1d1f] shadow-sm"
                        : "text-[#6e6e73]"
                    }`}
                  >
                    {v.label}
                    <span className="ml-1 tabular-nums text-[#aeaeb2]">
                      {v.id === "stock"
                        ? products.filter((p) => p.availableQty > 0).length
                        : products.filter((p) => (p.faultyQty || 0) > 0).length}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-[hsl(var(--muted))]/30 text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
                  <tr>
                    <th className="text-left px-3 py-2.5">Product / Model</th>
                    <th className="text-right px-3 py-2.5">
                      {inventoryView === "faulty" ? "Faulty qty" : "Qty"}
                    </th>
                    {inventoryView === "faulty" ? (
                      <>
                        <th className="text-left px-3 py-2.5">Came from</th>
                        <th className="text-left px-3 py-2.5">Went to</th>
                      </>
                    ) : null}
                    {inventoryView === "stock" ? (
                      <>
                        <th className="text-right px-3 py-2.5">{CRM_PRICE_TIER_LABELS.retail}</th>
                        <th className="text-right px-3 py-2.5">{CRM_PRICE_TIER_LABELS.wholesale}</th>
                        <th className="text-right px-3 py-2.5">{CRM_PRICE_TIER_LABELS.dealership}</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(inventoryView === "stock"
                    ? products.filter((p) => p.availableQty > 0)
                    : products.filter((p) => (p.faultyQty || 0) > 0)
                  ).map((p) => (
                      <tr key={p.id} className="hover:bg-[hsl(var(--muted))]/10">
                        <td className="px-3 py-2.5 min-w-0">
                          <p className="font-medium truncate">{p.description}</p>
                          {p.model && p.model !== p.description && (
                            <p className="font-mono text-[10px] text-[hsl(var(--muted-foreground))] truncate">{p.model}</p>
                          )}
                        </td>
                        <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${
                          inventoryView === "faulty" ? "text-amber-700" : "text-[#1faca6]"
                        }`}>
                          {inventoryView === "faulty" ? p.faultyQty || 0 : p.availableQty} {p.unit}
                        </td>
                        {inventoryView === "faulty" ? (
                          <>
                            <td className="px-3 py-2.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                              {faultyTrailByKey.get((p.model || p.description || "").trim().toLowerCase())?.from ||
                                faultyTrailByKey.get((p.description || "").trim().toLowerCase())?.from ||
                                "At this branch"}
                            </td>
                            <td className="px-3 py-2.5 text-[11px] text-[hsl(var(--muted-foreground))]">
                              {faultyTrailByKey.get((p.model || p.description || "").trim().toLowerCase())?.to ||
                                faultyTrailByKey.get((p.description || "").trim().toLowerCase())?.to ||
                                "—"}
                            </td>
                          </>
                        ) : null}
                        {inventoryView === "stock" ? (
                          <>
                            <td className="px-3 py-2.5 text-right tabular-nums">{formatPkr(lookupCrmUnitPrice(priceMap, p.model, "retail"))}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{formatPkr(lookupCrmUnitPrice(priceMap, p.model, "wholesale"))}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{formatPkr(lookupCrmUnitPrice(priceMap, p.model, "dealership"))}</td>
                          </>
                        ) : null}
                      </tr>
                    ))}
                  {(inventoryView === "stock"
                    ? products.filter((p) => p.availableQty > 0)
                    : products.filter((p) => (p.faultyQty || 0) > 0)
                  ).length === 0 && (
                    <tr>
                      <td colSpan={inventoryView === "stock" ? 5 : 4} className="px-3 py-10 text-center text-[hsl(var(--muted-foreground))]">
                        {inventoryView === "faulty"
                          ? "No faulty units at this branch"
                          : "No stock at this branch"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === "history" && (
          <BranchPosStockHistory
            branchId={branchId}
            branchName={branchName}
            userName={userName}
          />
        )}

        {tab === "sales" && (
          <div className="rounded-xl border bg-[hsl(var(--card))] overflow-hidden">
            <div className="px-4 py-3 border-b">
              <p className="text-sm font-semibold">Branch sales receipts</p>
            </div>
            <table className="w-full text-sm">
              <thead className="bg-[hsl(var(--muted))]/30 text-xs">
                <tr>
                  <th className="text-left px-3 py-2">Receipt</th>
                  <th className="text-left px-3 py-2">Customer</th>
                  <th className="text-right px-3 py-2">Total</th>
                  <th className="text-left px-3 py-2">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {sales.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-mono text-xs">{s.receiptNumber}</td>
                    <td className="px-3 py-2">{s.customerName || "—"}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">
                      PKR {s.total.toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]">
                      {new Date(s.createdAt).toLocaleString("en-PK")}
                    </td>
                  </tr>
                ))}
                {sales.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-10 text-center text-[hsl(var(--muted-foreground))]">
                      No sales yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showNewOrder && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4">
          <div className="w-full sm:max-w-3xl max-h-[96dvh] overflow-y-auto overscroll-contain">
            <BranchPosSaleForm
              kind="order"
              products={products}
              branchName={branchName}
              branchId={branchId}
              userName={userName}
              onCancel={() => setShowNewOrder(false)}
              onSaved={() => {
                setShowNewOrder(false)
                void loadAll()
                setTab("orders")
              }}
            />
          </div>
        </div>
      )}

      {showNewQuotation && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4">
          <div className="w-full sm:max-w-3xl max-h-[96dvh] overflow-y-auto overscroll-contain relative">
            <button
              type="button"
              className="absolute right-3 top-3 z-10 sm:hidden"
              onClick={() => setShowNewQuotation(false)}
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
            <BranchPosSaleForm
              kind="quotation"
              products={products}
              branchName={branchName}
              branchId={branchId}
              userName={userName}
              onCancel={() => setShowNewQuotation(false)}
              onSaved={() => {
                setShowNewQuotation(false)
                void loadAll()
                setTab("quotations")
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
