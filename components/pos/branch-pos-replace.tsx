"use client"

import { useMemo, useState } from "react"
import { createPortal } from "react-dom"
import {
  canReplaceOrderItem,
  rowToOrder,
  type Order,
  type OrderReplacementDisposition,
} from "@/lib/orders"
import { getAllocationsForOrderItem } from "@/lib/order-fulfillment-serials"
import { replaceOrderItem } from "@/lib/order-replacement"
import { parseProductQrPayload } from "@/lib/parse-product-qr"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/toast"
import { AlertTriangle, Loader2, RefreshCw, X } from "lucide-react"

function extractSerial(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  try {
    const parsed = parseProductQrPayload(trimmed)
    if (parsed.serialNumber?.trim()) return parsed.serialNumber.trim()
  } catch {
    // plain text
  }
  return trimmed.split(/[\s,;]+/)[0]?.trim() ?? trimmed
}

const fieldClass =
  "w-full h-10 rounded-md border bg-[hsl(var(--background))] px-3 text-sm outline-none focus:ring-2 focus:ring-[#1faca6]/30"

export function BranchPosReplace({
  order,
  userName,
  onClose,
  onComplete,
}: {
  order: Order
  userName: string
  onClose: () => void
  onComplete: (order: Order) => void
}) {
  const { toast } = useToast()
  const replaceableLines = useMemo(
    () => order.items.filter((item) => !item.isCustom && Math.floor(Number(item.qty) || 0) > 0),
    [order.items],
  )
  const [orderItemId, setOrderItemId] = useState(replaceableLines[0]?.id || "")
  const [oldSerial, setOldSerial] = useState("")
  const [newSerial, setNewSerial] = useState("")
  const [disposition, setDisposition] = useState<OrderReplacementDisposition>("faulty")
  const [reason, setReason] = useState("")
  const [photos, setPhotos] = useState<File[]>([])
  const [submitting, setSubmitting] = useState(false)

  const selectedLine = replaceableLines.find((item) => item.id === orderItemId)
  const lineAllocations = useMemo(
    () => (orderItemId ? getAllocationsForOrderItem(order, orderItemId) : []),
    [order, orderItemId],
  )
  const requiresSerial = lineAllocations.length > 0

  if (!canReplaceOrderItem(order) || replaceableLines.length === 0) return null
  if (typeof document === "undefined") return null

  async function uploadPhotos(): Promise<string[]> {
    if (photos.length === 0) return []
    const fd = new FormData()
    for (const file of photos) fd.append("files", file)
    fd.append("folder", "replacement-evidence")
    const res = await fetch("/api/upload", { method: "POST", body: fd })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || "Could not upload photos")
    return (data.urls as string[]) || []
  }

  async function handleSubmit() {
    if (!selectedLine) return
    if (requiresSerial) {
      if (!oldSerial.trim()) {
        toast({ type: "error", title: "Select the serial being taken back" })
        return
      }
      if (!newSerial.trim()) {
        toast({ type: "error", title: "Scan or type the new unit from this branch" })
        return
      }
    }
    if (!reason.trim()) {
      toast({
        type: "error",
        title: "Reason required",
        message: "e.g. Faulty battery, damaged, customer complaint",
      })
      return
    }

    setSubmitting(true)
    try {
      const photoUrls = await uploadPhotos()
      const updated = await replaceOrderItem({
        orderId: order.id,
        orderItemId: selectedLine.id,
        oldSerialNumber: oldSerial.trim() || undefined,
        newSerialNumber: newSerial.trim() || undefined,
        disposition,
        reason: reason.trim(),
        photoUrls,
        replacedBy: userName || "Branch POS",
      })
      onComplete(rowToOrder(updated))
      toast({
        type: "success",
        title: "Item replaced",
        message:
          disposition === "faulty"
            ? "New unit taken from this branch. Old unit is in Inventory → Faulty."
            : "New unit taken from this branch. Old unit is back in sellable stock.",
      })
      onClose()
    } catch (err) {
      toast({
        type: "error",
        title: "Replacement failed",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[94vh] overflow-hidden rounded-t-2xl sm:rounded-xl border bg-[hsl(var(--card))] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b shrink-0">
          <div>
            <p className="text-sm font-semibold flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-[#1faca6]" />
              Replace item
            </p>
            <p className="text-xs font-mono text-[#1faca6] mt-0.5">{order.orderNumber}</p>
          </div>
          <button
            type="button"
            className="h-8 w-8 inline-flex items-center justify-center rounded-full hover:bg-[hsl(var(--muted))] cursor-pointer"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            Take the old unit back and give a new one from <span className="font-semibold">this branch</span> only.
            Stock updates immediately.
          </p>

          <div>
            <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Order line</label>
            <select
              value={orderItemId}
              onChange={(e) => {
                setOrderItemId(e.target.value)
                setOldSerial("")
                setNewSerial("")
              }}
              className={`mt-1 ${fieldClass} cursor-pointer`}
            >
              {replaceableLines.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.description} · {item.qty} {item.unit}
                </option>
              ))}
            </select>
          </div>

          {requiresSerial ? (
            <>
              <div>
                <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">
                  Old serial (from this order)
                </label>
                <select
                  value={oldSerial}
                  onChange={(e) => setOldSerial(e.target.value)}
                  className={`mt-1 ${fieldClass} font-mono cursor-pointer`}
                >
                  <option value="">Select…</option>
                  {lineAllocations.map((a) => (
                    <option key={a.serialNumber} value={a.serialNumber}>
                      {a.serialNumber}
                    </option>
                  ))}
                </select>
                <input
                  value={oldSerial}
                  onChange={(e) => setOldSerial(extractSerial(e.target.value))}
                  placeholder="Or scan / type"
                  className={`mt-1.5 ${fieldClass} font-mono`}
                />
              </div>
              <div>
                <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">
                  New serial (from this branch)
                </label>
                <input
                  value={newSerial}
                  onChange={(e) => setNewSerial(extractSerial(e.target.value))}
                  placeholder="Scan replacement unit"
                  className={`mt-1 ${fieldClass} font-mono`}
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">
                  Old serial (optional)
                </label>
                <input
                  value={oldSerial}
                  onChange={(e) => setOldSerial(extractSerial(e.target.value))}
                  placeholder="If the returned unit has a serial"
                  className={`mt-1 ${fieldClass} font-mono`}
                />
              </div>
              <div>
                <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">
                  New serial (optional if no QR)
                </label>
                <input
                  value={newSerial}
                  onChange={(e) => setNewSerial(extractSerial(e.target.value))}
                  placeholder="Scan new unit, or leave blank for qty-only"
                  className={`mt-1 ${fieldClass} font-mono`}
                />
                <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-1">
                  1 unit will be deducted from this branch either way.
                </p>
              </div>
            </>
          )}

          <div>
            <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">
              Where does the old unit go?
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDisposition("faulty")}
                className={`rounded-lg border px-3 py-2.5 text-left text-sm cursor-pointer ${
                  disposition === "faulty"
                    ? "border-amber-400 bg-amber-50 ring-1 ring-amber-300"
                    : "hover:bg-[hsl(var(--muted))]/40"
                }`}
              >
                <span className="font-semibold flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                  Faulty
                </span>
                <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-0.5">
                  POS Inventory → Faulty
                </p>
              </button>
              <button
                type="button"
                onClick={() => setDisposition("main")}
                className={`rounded-lg border px-3 py-2.5 text-left text-sm cursor-pointer ${
                  disposition === "main"
                    ? "border-[#1faca6] bg-[#1faca6]/10 ring-1 ring-[#1faca6]/40"
                    : "hover:bg-[hsl(var(--muted))]/40"
                }`}
              >
                <span className="font-semibold">In stock</span>
                <p className="text-[11px] text-[hsl(var(--muted-foreground))] mt-0.5">
                  Good — sellable again
                </p>
              </button>
            </div>
          </div>

          <div>
            <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Reason</label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="e.g. Faulty battery, not charging, physical damage…"
              className="mt-1 w-full rounded-md border bg-[hsl(var(--background))] px-3 py-2 text-sm resize-none outline-none focus:ring-2 focus:ring-[#1faca6]/30"
            />
          </div>

          <div>
            <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">
              Photos (optional)
            </label>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => setPhotos(Array.from(e.target.files || []))}
              className={`mt-1 ${fieldClass} file:mr-2 file:border-0 file:text-xs py-1.5`}
            />
          </div>
        </div>

        <div className="border-t px-4 py-3 flex justify-end gap-2 shrink-0">
          <Button type="button" size="sm" variant="outline" className="h-9 text-xs" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-9 text-xs bg-[#1faca6] hover:bg-[#17857f] text-white"
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Replace now
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
