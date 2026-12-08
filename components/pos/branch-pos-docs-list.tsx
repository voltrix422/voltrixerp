"use client"

import { useEffect, useMemo, useState } from "react"
import {
  deleteOrder,
  getOrderAmountPaid,
  getOrderCreditBalance,
  getOrderReturnAmount,
  getReturnedLinesSummary,
  getItemRemainingReturnableQty,
  getItemOriginalQty,
  getOrderPaymentProofUrls,
  hasOutstandingCredit,
  normalizeOrderPaymentTerms,
  saveOrder,
  postOrderToFbr,
  canReturnOrder,
  canReplaceOrderItem,
  canAddReturnPayment,
  orderHasAnyReturns,
  isOrderReturned,
  isReturnPaymentDeletable,
  getOrderReturnPaymentProofUrls,
  getOrderReturnRefundProofUrls,
  type Order,
  type OrderPayment,
} from "@/lib/orders"
import { deleteQuotation, saveQuotation, type Quotation } from "@/lib/quotations"
import { OrderReturn, ReturnPaymentCapture } from "@/components/crm/order-return"
import { OrderStatusBadge } from "@/components/crm/order-status-badge"
import { CrmLineItemsDisplay } from "@/components/crm/crm-line-items-display"
import { Button } from "@/components/ui/button"
import { useToast } from "@/components/ui/toast"
import { useDialog } from "@/components/ui/dialog-provider"
import { uploadFiles } from "@/lib/upload"
import {
  CheckCircle2,
  DollarSign,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Truck,
  X,
} from "lucide-react"
import { downloadInvoicePDF } from "@/lib/generate-invoice-pdf"
import { downloadQuotationPDF } from "@/lib/generate-quotation-pdf"
import {
  getPosOrderCompanyAmount,
  getPosOrderProfit,
  summarizePosOrdersProfit,
} from "@/lib/branch-pos-profit"
import { PosDeliverScanDialog } from "@/components/pos/pos-deliver-scan-dialog"
import {
  downloadPosOrdersExcel,
  downloadPosOrdersPdf,
  orderToPosExportRow,
} from "@/lib/generate-pos-orders-export"
import { BranchPosReplace } from "@/components/pos/branch-pos-replace"
import { PosOrderWarrantyPanel } from "@/components/pos/pos-order-warranty-panel"
import { canRetryFbrPost, fbrStatusLabel, normalizeFbrStatus } from "@/lib/fbr-status"
import { FbrInvoiceQr } from "@/components/pos/fbr-invoice-qr"

type DocKind = "order" | "quotation"
type CreditFilter = "all" | "credit" | "paid" | "returned"

const PAYMENT_METHODS = ["Cash", "Bank transfer", "Card", "JazzCash", "EasyPaisa", "Other"] as const

const QUOTATION_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  sent: "Sent",
  accepted: "Accepted",
  rejected: "Rejected",
  expired: "Expired",
  converted: "Converted",
}

const QUOTATION_STATUS_COLORS: Record<string, string> = {
  draft: "bg-gray-50 text-gray-600 border-gray-200",
  pending_approval: "bg-amber-50 text-amber-700 border-amber-200",
  sent: "bg-blue-50 text-blue-700 border-blue-200",
  accepted: "bg-emerald-50 text-emerald-700 border-emerald-200",
  rejected: "bg-red-50 text-red-700 border-red-200",
  expired: "bg-gray-50 text-gray-500 border-gray-200",
  converted: "bg-violet-50 text-violet-700 border-violet-200",
}

function formatPkr(n: number) {
  return `PKR ${n.toLocaleString("en-PK", { maximumFractionDigits: 0 })}`
}

function FbrStatusBadge({ order }: { order: Order }) {
  const status = normalizeFbrStatus(order.fbrStatus)
  if (!status) {
    return <span className="text-[hsl(var(--muted-foreground))]">—</span>
  }
  const colors =
    status === "sent"
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : status === "failed"
        ? "bg-red-50 text-red-700 border-red-200"
        : "bg-amber-50 text-amber-800 border-amber-200"
  return (
    <span className={`inline-flex max-w-full items-center px-2 py-0.5 rounded-md border text-[10px] font-medium ${colors}`}>
      <span>{fbrStatusLabel(status)}</span>
      {status === "sent" && order.fbrInvoiceNumber ? (
        <span className="ml-1 font-mono truncate">{order.fbrInvoiceNumber}</span>
      ) : null}
    </span>
  )
}

function DocDetailModal({
  kind,
  doc,
  busy,
  onClose,
  onDeliver,
  onDelete,
  onSaved,
  userName,
}: {
  kind: DocKind
  doc: Order | Quotation
  busy?: boolean
  onClose: () => void
  onDeliver?: () => void
  onDelete?: () => void
  onSaved?: (order: Order) => void
  userName: string
}) {
  const { toast } = useToast()
  const { confirm } = useDialog()
  const number = kind === "order" ? (doc as Order).orderNumber : (doc as Quotation).quotationNumber
  const title = kind === "order" ? "Order details" : "Quotation details"
  const order = kind === "order" ? (doc as Order) : null

  const [editing, setEditing] = useState(false)
  const [addingPayment, setAddingPayment] = useState(false)
  const [showReturn, setShowReturn] = useState(false)
  const [showReplace, setShowReplace] = useState(false)
  const [showReturnPayment, setShowReturnPayment] = useState(false)
  const [saving, setSaving] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [deletingRefundId, setDeletingRefundId] = useState<string | null>(null)
  const [postingFbr, setPostingFbr] = useState(false)
  const [fbrSandbox, setFbrSandbox] = useState(false)

  useEffect(() => {
    fetch("/api/fbr/settings")
      .then((r) => r.json())
      .then((d) => setFbrSandbox(d?.env === "sandbox"))
      .catch(() => setFbrSandbox(false))
  }, [])

  const [deliveryAddress, setDeliveryAddress] = useState(order?.deliveryAddress || doc.deliveryAddress || "")
  const [deliveryDate, setDeliveryDate] = useState(order?.deliveryDate || "")
  const [notes, setNotes] = useState(doc.notes || "")
  const [clientName, setClientName] = useState(doc.clientName || "")

  const [payAmount, setPayAmount] = useState(0)
  const [payMethod, setPayMethod] = useState<string>("Cash")
  const [payNotes, setPayNotes] = useState("")
  const [payFiles, setPayFiles] = useState<File[]>([])

  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null)
  const [editAmount, setEditAmount] = useState(0)
  const [editMethod, setEditMethod] = useState<string>("Cash")
  const [editDate, setEditDate] = useState("")
  const [editNotes, setEditNotes] = useState("")
  const [editFiles, setEditFiles] = useState<File[]>([])
  const [editProofUrls, setEditProofUrls] = useState<string[]>([])

  const paid = order ? getOrderAmountPaid(order) : 0
  const debt = order ? getOrderCreditBalance(order) : 0
  const onCredit = order ? hasOutstandingCredit(order) : false
  const returnAmount = order ? getOrderReturnAmount(order) : 0
  const hasReturns = order ? orderHasAnyReturns(order) : false
  const canReturn = order ? canReturnOrder(order) : false
  const canReplace = order ? canReplaceOrderItem(order) : false
  const canReturnPay = order ? canAddReturnPayment(order) : false
  const [attachingRefundProof, setAttachingRefundProof] = useState(false)
  const refundProofUrls = order ? getOrderReturnRefundProofUrls(order) : []

  function applyPaymentTerms(base: Order, nextPayments: OrderPayment[]): Order {
    let updated: Order = {
      ...base,
      payments: nextPayments,
      status: base.status === "draft" || base.status === "confirmed" ? "payment_added" : base.status,
    }
    const dueAfter = getOrderCreditBalance(updated)
    if (dueAfter <= 0.004) {
      updated = {
        ...updated,
        paymentTerms: "full",
        creditNote: base.creditNote,
      }
    } else {
      updated = {
        ...updated,
        paymentTerms: "credit",
        creditApprovedAt: base.creditApprovedAt || new Date().toISOString(),
        creditApprovedBy: base.creditApprovedBy || userName,
      }
    }
    return normalizeOrderPaymentTerms(updated)
  }

  function resetAddPaymentForm() {
    setAddingPayment(false)
    setPayAmount(0)
    setPayNotes("")
    setPayFiles([])
    setPayMethod("Cash")
  }

  function cancelEditPayment() {
    setEditingPaymentId(null)
    setEditFiles([])
    setEditProofUrls([])
  }

  function startEditPayment(payment: OrderPayment) {
    setAddingPayment(false)
    setEditingPaymentId(payment.id)
    setEditAmount(Number(payment.amount) || 0)
    setEditMethod(payment.method || "Cash")
    setEditDate((payment.date || "").slice(0, 10) || new Date().toISOString().slice(0, 10))
    setEditNotes(payment.notes || "")
    setEditFiles([])
    setEditProofUrls(getOrderPaymentProofUrls(payment))
  }

  async function handleDownloadPdf() {
    setExportingPdf(true)
    try {
      if (kind === "order") {
        await downloadInvoicePDF(doc as Order)
        toast({ type: "success", title: "Invoice PDF downloaded" })
      } else {
        await downloadQuotationPDF(doc as Quotation)
        toast({ type: "success", title: "Quotation PDF downloaded" })
      }
    } catch (err) {
      toast({
        type: "error",
        title: "Could not export PDF",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setExportingPdf(false)
    }
  }

  async function handleSaveEdit() {
    if (!order) return
    setSaving(true)
    try {
      const updated = await saveOrder({
        ...order,
        clientName: clientName.trim() || order.clientName,
        deliveryAddress: deliveryAddress.trim(),
        deliveryDate,
        notes,
      })
      toast({ type: "success", title: "Order updated" })
      setEditing(false)
      onSaved?.(updated)
    } catch (err) {
      toast({ type: "error", title: "Could not save", message: err instanceof Error ? err.message : undefined })
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteReturnPayment(paymentId: string) {
    if (!order || !isReturnPaymentDeletable(order)) return
    const payment = order.returnPayments?.find((p) => p.id === paymentId)
    if (!payment) return
    const ok = await confirm({
      type: "confirm",
      title: "Delete refund?",
      message: `Remove refund of ${formatPkr(payment.amount)}? Order balance and finance stats will update. Returned items stay unchanged.`,
      confirmLabel: "Delete refund",
    })
    if (!ok) return
    setDeletingRefundId(paymentId)
    try {
      const updated = await saveOrder({
        ...order,
        returnPayments: (order.returnPayments || []).filter((p) => p.id !== paymentId),
      })
      toast({ type: "success", title: "Refund removed" })
      onSaved?.(updated)
    } catch (err) {
      toast({
        type: "error",
        title: "Could not delete refund",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setDeletingRefundId(null)
    }
  }

  async function handleAddPayment() {
    if (!order) return
    const amount = Math.max(0, Number(payAmount) || 0)
    if (amount <= 0 && payFiles.length === 0) {
      toast({ type: "error", title: "Enter a payment amount or attach a proof" })
      return
    }
    setSaving(true)
    try {
      let proofUrls: string[] = []
      if (payFiles.length > 0) {
        proofUrls = await uploadFiles(payFiles, "payment-proofs")
      }
      const payment: OrderPayment = {
        id: `pay-${Date.now()}`,
        amount,
        method: payMethod,
        date: new Date().toISOString().slice(0, 10),
        notes: payNotes.trim() || "POS payment",
        proofUrls: proofUrls.length ? proofUrls : undefined,
        proofUrl: proofUrls[0],
        submissionStatus: "approved",
        createdAt: new Date().toISOString(),
        createdBy: userName,
      }
      const updated = applyPaymentTerms(order, [...(order.payments || []), payment])
      const saved = await saveOrder(updated)
      toast({ type: "success", title: "Payment added" })
      resetAddPaymentForm()
      onSaved?.(saved)
    } catch (err) {
      toast({ type: "error", title: "Could not add payment", message: err instanceof Error ? err.message : undefined })
    } finally {
      setSaving(false)
    }
  }

  async function handleSavePaymentEdit() {
    if (!order || !editingPaymentId) return
    const amount = Math.max(0, Number(editAmount) || 0)
    if (amount <= 0 && editProofUrls.length === 0 && editFiles.length === 0) {
      toast({ type: "error", title: "Enter a payment amount or keep at least one proof" })
      return
    }
    setSaving(true)
    try {
      let proofUrls = [...editProofUrls]
      if (editFiles.length > 0) {
        const uploaded = await uploadFiles(editFiles, "payment-proofs")
        proofUrls = [...proofUrls, ...uploaded]
      }
      const nextPayments = (order.payments || []).map((p) =>
        p.id === editingPaymentId
          ? {
              ...p,
              amount,
              method: editMethod,
              date: editDate || p.date,
              notes: editNotes.trim() || p.notes || "POS payment",
              proofUrls: proofUrls.length ? proofUrls : undefined,
              proofUrl: proofUrls[0],
              submissionStatus: p.submissionStatus || ("approved" as const),
            }
          : p,
      )
      const updated = applyPaymentTerms(order, nextPayments)
      const saved = await saveOrder(updated)
      toast({ type: "success", title: "Payment updated" })
      cancelEditPayment()
      onSaved?.(saved)
    } catch (err) {
      toast({
        type: "error",
        title: "Could not update payment",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleDeletePayment(paymentId: string) {
    if (!order) return
    const payment = order.payments?.find((p) => p.id === paymentId)
    if (!payment) return
    const ok = await confirm({
      type: "confirm",
      title: "Delete payment?",
      message: `Remove ${payment.method || "payment"} of ${formatPkr(payment.amount)}? Order balance will update.`,
      confirmLabel: "Delete payment",
    })
    if (!ok) return
    setSaving(true)
    try {
      const nextPayments = (order.payments || []).filter((p) => p.id !== paymentId)
      const updated = applyPaymentTerms(order, nextPayments)
      const saved = await saveOrder(updated)
      toast({ type: "success", title: "Payment removed" })
      if (editingPaymentId === paymentId) cancelEditPayment()
      onSaved?.(saved)
    } catch (err) {
      toast({
        type: "error",
        title: "Could not delete payment",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleRetryFbr(sandboxScenarioId?: string) {
    if (!order) return
    setPostingFbr(true)
    try {
      const updated = await postOrderToFbr(order.id, {
        sandboxScenarioId: sandboxScenarioId || undefined,
      })
      onSaved?.(updated)
      const status = normalizeFbrStatus(updated.fbrStatus)
      toast({
        type: status === "failed" ? "error" : "success",
        title:
          status === "sent"
            ? sandboxScenarioId
              ? `FBR ${sandboxScenarioId} sent`
              : "Sent to FBR"
            : status === "pending"
              ? "FBR still pending"
              : "FBR post failed",
        message: updated.fbrInvoiceNumber || updated.fbrError || undefined,
      })
    } catch (err) {
      toast({
        type: "error",
        title: "Could not post to FBR",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setPostingFbr(false)
    }
  }

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] overflow-hidden rounded-t-2xl sm:rounded-xl border bg-[hsl(var(--card))] shadow-xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b shrink-0">
          <div>
            <p className="text-sm font-semibold">{title}</p>
            <p className="text-xs font-mono text-[#1faca6] mt-0.5">{number}</p>
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} disabled={busy || saving}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="overflow-y-auto p-4 space-y-4 flex-1 min-h-0">
          {order && onCredit && (
            <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              On credit — due {formatPkr(debt)}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Client</p>
              {editing ? (
                <input value={clientName} onChange={(e) => setClientName(e.target.value)} className="mt-1 w-full h-9 rounded-md border px-2 text-sm" />
              ) : (
                <p className="font-medium mt-0.5">{doc.clientName || "—"}</p>
              )}
            </div>
            <div>
              <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Status</p>
              <div className="mt-1">
                {kind === "order" ? (
                  <OrderStatusBadge status={(doc as Order).status} />
                ) : (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-medium ${
                      QUOTATION_STATUS_COLORS[(doc as Quotation).status] || ""
                    }`}
                  >
                    {QUOTATION_STATUS_LABELS[(doc as Quotation).status] || (doc as Quotation).status}
                  </span>
                )}
              </div>
            </div>
            <div>
              <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Created</p>
              <p className="mt-0.5">{new Date(doc.createdAt).toLocaleString("en-PK")}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Total</p>
              <p className="font-semibold mt-0.5 tabular-nums">{formatPkr(doc.total)}</p>
            </div>
            {order && (
              <>
                <div>
                  <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Paid</p>
                  <p className="font-medium mt-0.5 tabular-nums text-emerald-700">{formatPkr(paid)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">On credit / due</p>
                  <p className="font-medium mt-0.5 tabular-nums text-amber-700">{formatPkr(debt)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Owed to company</p>
                  <p className="font-medium mt-0.5 tabular-nums">{formatPkr(getPosOrderCompanyAmount(order))}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Profit</p>
                  <p
                    className={`font-medium mt-0.5 tabular-nums ${
                      getPosOrderProfit(order) >= 0 ? "text-emerald-700" : "text-red-600"
                    }`}
                  >
                    {formatPkr(getPosOrderProfit(order))}
                  </p>
                </div>
              </>
            )}
            <div className="sm:col-span-2">
              <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Delivery address</p>
              {editing ? (
                <input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} className="mt-1 w-full h-9 rounded-md border px-2 text-sm" />
              ) : (
                <p className="mt-0.5">{doc.deliveryAddress || "—"}</p>
              )}
            </div>
            {kind === "order" && (
              <div>
                <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Delivery date</p>
                {editing ? (
                  <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="mt-1 w-full h-9 rounded-md border px-2 text-sm" />
                ) : (
                  <p className="mt-0.5">{order?.deliveryDate || "—"}</p>
                )}
              </div>
            )}
            {kind === "quotation" && (doc as Quotation).validUntil && (
              <div>
                <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Valid until</p>
                <p className="mt-0.5">{(doc as Quotation).validUntil}</p>
              </div>
            )}
            <div className="sm:col-span-2">
              <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Notes</p>
              {editing ? (
                <input value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full h-9 rounded-md border px-2 text-sm" />
              ) : (
                <p className="mt-0.5 text-[hsl(var(--muted-foreground))]">{doc.notes || "—"}</p>
              )}
            </div>
          </div>

          {order && (
            <div className="rounded-md border px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] uppercase font-semibold text-[hsl(var(--muted-foreground))]">FBR invoice</p>
                {(canRetryFbrPost(order.fbrStatus) || fbrSandbox) && (
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {canRetryFbrPost(order.fbrStatus) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] px-2"
                        disabled={postingFbr || saving || busy}
                        onClick={() => void handleRetryFbr()}
                      >
                        {postingFbr ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                        Retry FBR
                      </Button>
                    ) : null}
                    {fbrSandbox ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[10px] px-2 border-[#1a9f9a] text-[#1a9f9a]"
                        disabled={postingFbr || saving || busy}
                        onClick={() => void handleRetryFbr("SN017")}
                        title="FBR sandbox: Sale of Goods where FED is Charged in ST Mode"
                      >
                        Post SN017
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
              <FbrStatusBadge order={order} />
              {order.fbrError ? (
                <p className="text-xs text-red-600">{order.fbrError}</p>
              ) : null}
              {normalizeFbrStatus(order.fbrStatus) === "sent" && order.fbrInvoiceNumber ? (
                <FbrInvoiceQr invoiceNumber={order.fbrInvoiceNumber} />
              ) : null}
            </div>
          )}

          <div>
            <p className="text-[10px] uppercase font-semibold text-[hsl(var(--muted-foreground))] mb-2">Items</p>
            <CrmLineItemsDisplay items={doc.items} showCompanyPrice={kind === "order"} />
          </div>

          {order && (order.replacementLines?.length ?? 0) > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2.5 space-y-1.5">
              <p className="text-[10px] uppercase font-semibold text-amber-800">Replacements</p>
              <ul className="space-y-1 text-xs text-amber-900">
                {order.replacementLines!.map((r) => (
                  <li key={r.id}>
                    {r.oldSerialNumber && r.newSerialNumber
                      ? `${r.oldSerialNumber} → ${r.newSerialNumber}`
                      : `${r.qty} ${r.unit || "pcs"} swapped`}
                    {" · "}
                    {r.disposition === "faulty" ? "to Faulty" : "to In stock"}
                    {r.reason ? ` · ${r.reason}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {order && order.status === "delivered" && (
            <PosOrderWarrantyPanel
              order={order}
              userName={userName}
              onUpdated={(updated) => onSaved?.(updated)}
            />
          )}

          {order && (order.payments?.length ?? 0) > 0 && (
            <div>
              <p className="text-[10px] uppercase font-semibold text-[hsl(var(--muted-foreground))] mb-2">Payments</p>
              <ul className="space-y-2">
                {order.payments!.map((p) => {
                  const isEditing = editingPaymentId === p.id
                  const proofUrls = isEditing ? editProofUrls : getOrderPaymentProofUrls(p)
                  return (
                  <li key={p.id} className="rounded-md border px-3 py-2 text-xs space-y-2">
                    {isEditing ? (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold">Edit payment</p>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Amount (PKR)</label>
                            <input
                              type="number"
                              min={0}
                              value={editAmount || ""}
                              onChange={(e) => setEditAmount(Number(e.target.value) || 0)}
                              className="w-full h-9 rounded-md border px-2 text-sm"
                            />
                            <button
                              type="button"
                              className="text-[10px] text-[#1faca6] underline"
                              onClick={() =>
                                setEditAmount(Math.round(debt + (Number(p.amount) || 0) > 0 ? debt + (Number(p.amount) || 0) : order.total))
                              }
                            >
                              Fill remaining due
                            </button>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Method</label>
                            <select
                              value={editMethod}
                              onChange={(e) => setEditMethod(e.target.value)}
                              className="w-full h-9 rounded-md border px-2 text-sm bg-[hsl(var(--background))]"
                            >
                              {PAYMENT_METHODS.map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Payment date</label>
                          <input
                            type="date"
                            value={editDate}
                            onChange={(e) => setEditDate(e.target.value)}
                            className="w-full h-9 rounded-md border px-2 text-sm"
                          />
                        </div>
                        <input
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Payment notes"
                          className="w-full h-9 rounded-md border px-2 text-sm"
                        />
                        {proofUrls.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Proofs</p>
                            {proofUrls.map((url) => (
                              <div key={url} className="flex items-center justify-between gap-2 rounded border px-2 py-1.5">
                                <a href={url} target="_blank" rel="noreferrer" className="text-[#1faca6] underline truncate">
                                  View attachment
                                </a>
                                <button
                                  type="button"
                                  className="text-red-600 hover:underline shrink-0"
                                  onClick={() => setEditProofUrls((prev) => prev.filter((u) => u !== url))}
                                >
                                  Remove
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="space-y-1">
                          <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Add proof</label>
                          <input
                            type="file"
                            accept="image/*,.pdf"
                            multiple
                            onChange={(e) => setEditFiles(Array.from(e.target.files || []))}
                            className="w-full text-xs"
                          />
                          {editFiles.length > 0 && (
                            <p className="text-[10px] text-[hsl(var(--muted-foreground))]">
                              {editFiles.length} new file{editFiles.length === 1 ? "" : "s"} ready to upload
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 text-xs bg-[#1faca6] hover:bg-[#17857f] text-white"
                            disabled={saving}
                            onClick={() => void handleSavePaymentEdit()}
                          >
                            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                            Save changes
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            disabled={saving}
                            onClick={cancelEditPayment}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between gap-2 items-start">
                          <div className="min-w-0">
                            <div className="flex justify-between gap-2">
                              <span className="font-medium capitalize">{p.method || "Payment"}</span>
                              <span className="tabular-nums font-semibold">{formatPkr(p.amount)}</span>
                            </div>
                            <p className="text-[hsl(var(--muted-foreground))]">{p.date} · {p.createdBy}</p>
                            {p.notes && <p>{p.notes}</p>}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={saving || addingPayment}
                              onClick={() => startEditPayment(p)}
                              className="p-1.5 rounded border hover:bg-[hsl(var(--muted))]/40 cursor-pointer disabled:opacity-50"
                              title="Edit payment"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeletePayment(p.id)}
                              className="p-1.5 rounded border text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                              title="Delete payment"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {proofUrls.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {proofUrls.map((url) => (
                              <a key={url} href={url} target="_blank" rel="noreferrer" className="text-[#1faca6] underline">
                                View attachment
                              </a>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                  )
                })}
              </ul>
            </div>
          )}

          {addingPayment && order && (
            <div className="rounded-lg border p-3 space-y-3 bg-[hsl(var(--muted))]/10">
              <p className="text-xs font-semibold">Add payment</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Amount (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    value={payAmount || ""}
                    onChange={(e) => setPayAmount(Number(e.target.value) || 0)}
                    className="w-full h-9 rounded-md border px-2 text-sm"
                    placeholder={String(Math.round(debt || order.total))}
                  />
                  <button type="button" className="text-[10px] text-[#1faca6] underline" onClick={() => setPayAmount(Math.round(debt || order.total))}>
                    Pay full due
                  </button>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] uppercase text-[hsl(var(--muted-foreground))]">Method</label>
                  <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="w-full h-9 rounded-md border px-2 text-sm bg-[hsl(var(--background))]">
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>
              <input
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Payment notes"
                className="w-full h-9 rounded-md border px-2 text-sm"
              />
              <input
                type="file"
                accept="image/*,.pdf"
                multiple
                onChange={(e) => setPayFiles(Array.from(e.target.files || []))}
                className="w-full text-xs"
              />
              <div className="flex gap-2">
                <Button type="button" size="sm" className="h-8 text-xs bg-[#1faca6] hover:bg-[#17857f] text-white" disabled={saving} onClick={() => void handleAddPayment()}>
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <DollarSign className="h-3.5 w-3.5" />}
                  Save payment
                </Button>
                <Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={saving} onClick={resetAddPaymentForm}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {order && hasReturns && (
            <div className="rounded-lg border border-orange-200 bg-orange-50/80 dark:bg-orange-950/30 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-[10px] font-bold uppercase tracking-wide text-orange-800 dark:text-orange-200">
                  {isOrderReturned(order) ? "Order returned" : "Partial return"}
                </p>
                {canReturnPay && !showReturnPayment && (
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 text-[10px] bg-orange-500 hover:bg-orange-600 text-white"
                    onClick={() => setShowReturnPayment(true)}
                  >
                    Add return payment
                  </Button>
                )}
              </div>
              {order.returnReason && (
                <p className="text-xs text-orange-900 dark:text-orange-100">
                  <span className="font-semibold">Reason:</span> {order.returnReason}
                </p>
              )}
              <div className="rounded-md border border-orange-200 dark:border-orange-800 overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-orange-100/60 dark:bg-orange-900/30 text-left text-[10px] uppercase text-orange-800 dark:text-orange-200">
                      <th className="px-2 py-1.5">Item</th>
                      <th className="px-2 py-1.5 text-right">Returned</th>
                      <th className="px-2 py-1.5 text-right">Remaining</th>
                    </tr>
                  </thead>
                  <tbody>
                    {getReturnedLinesSummary(order).map((line) => {
                      const remainingItem = order.items.find((i) => i.id === line.orderItemId)
                      const remaining = remainingItem
                        ? getItemRemainingReturnableQty(order, remainingItem)
                        : 0
                      const original = remainingItem
                        ? getItemOriginalQty(order, remainingItem)
                        : line.qty
                      return (
                        <tr key={line.orderItemId} className="border-t border-orange-200/70">
                          <td className="px-2 py-1.5">{line.description}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums font-medium">
                            {line.qty} / {original}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{remaining}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-orange-800 dark:text-orange-200">
                <div>
                  <p className="font-bold uppercase text-[10px]">Refunded to customer</p>
                  <p className="mt-0.5 font-medium tabular-nums">{formatPkr(returnAmount)}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {refundProofUrls.map((url, idx) => (
                      <span key={`${url}-${idx}`} className="inline-flex items-center gap-1">
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline text-[#1faca6] text-[10px]"
                        >
                          {refundProofUrls.length > 1 ? `Screenshot ${idx + 1}` : "View screenshot"}
                        </a>
                        {canReturnPay && (
                          <button
                            type="button"
                            className="text-orange-700/70 hover:text-red-600 cursor-pointer"
                            title="Remove attachment"
                            onClick={() => {
                              if (!order) return
                              void saveOrder({
                                ...order,
                                returnRefundProofUrls: refundProofUrls.filter((u) => u !== url),
                              }).then((updated) => onSaved?.(updated))
                            }}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    ))}
                    {canReturnPay && (
                      <label className="inline-flex items-center gap-1 text-[10px] font-medium cursor-pointer hover:underline">
                        {attachingRefundProof ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Paperclip className="h-3 w-3" />
                        )}
                        {attachingRefundProof ? "Uploading…" : "Attach screenshot"}
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          multiple
                          className="hidden"
                          disabled={attachingRefundProof}
                          onChange={(e) => {
                            const files = e.target.files
                            e.target.value = ""
                            if (!files?.length || !order) return
                            setAttachingRefundProof(true)
                            void uploadFiles(Array.from(files), "payment-proofs")
                              .then((uploaded) =>
                                saveOrder({
                                  ...order,
                                  returnRefundProofUrls: [...refundProofUrls, ...uploaded],
                                }),
                              )
                              .then((updated) => {
                                onSaved?.(updated)
                                toast({ type: "success", title: "Refund proof attached" })
                              })
                              .catch((err) => {
                                toast({
                                  type: "error",
                                  title: "Could not attach screenshot",
                                  message: err instanceof Error ? err.message : undefined,
                                })
                              })
                              .finally(() => setAttachingRefundProof(false))
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
                <div>
                  <p className="font-bold uppercase text-[10px]">Stock</p>
                  <p className="mt-0.5">
                    {order.inventoryReturnedAt ? "Fully restored" : "Returned qty restored to branch stock"}
                  </p>
                </div>
              </div>
              {(order.returnPayments?.length ?? 0) > 0 && (
                <ul className="space-y-1.5">
                  {order.returnPayments!.map((p) => (
                    <li key={p.id} className="rounded border border-orange-200/80 bg-white/60 dark:bg-orange-950/20 px-2 py-1.5 text-[11px]">
                      <div className="flex justify-between gap-2 items-start">
                        <div className="min-w-0">
                          <div className="flex justify-between gap-2">
                            <span>{p.method || "Refund"}</span>
                            <span className="font-semibold tabular-nums">{formatPkr(p.amount)}</span>
                          </div>
                          <p className="text-orange-700/80">{p.date} · {p.createdBy}</p>
                          {getOrderReturnPaymentProofUrls(p).map((url) => (
                            <a key={url} href={url} target="_blank" rel="noreferrer" className="text-[#1faca6] underline text-[10px] mr-2">
                              View proof
                            </a>
                          ))}
                        </div>
                        {canReturnPay && (
                          <button
                            type="button"
                            disabled={deletingRefundId === p.id}
                            onClick={() => void handleDeleteReturnPayment(p.id)}
                            className="p-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0 disabled:opacity-50"
                            title="Delete refund"
                          >
                            {deletingRefundId === p.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2 px-4 py-3 border-t shrink-0 bg-[hsl(var(--muted))]/10">
          {!editing && !addingPayment && !editingPaymentId && !showReturn && !showReplace && !showReturnPayment && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 text-xs"
              disabled={busy || saving || exportingPdf}
              onClick={() => void handleDownloadPdf()}
            >
              {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
              {kind === "order" ? "Download invoice" : "Download PDF"}
            </Button>
          )}
          {kind === "order" && order && !editing && !addingPayment && !editingPaymentId && !showReplace && (
            <>
              <Button type="button" size="sm" variant="outline" className="h-9 text-xs" disabled={busy || saving} onClick={() => setEditing(true)}>
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                disabled={busy || saving}
                onClick={() => {
                  cancelEditPayment()
                  setAddingPayment(true)
                }}
              >
                <DollarSign className="h-3.5 w-3.5" /> Add payment
              </Button>
              {canReplace && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 text-xs border-[#1faca6] text-[#17857f] hover:bg-[#1faca6]/10"
                  disabled={busy || saving}
                  onClick={() => setShowReplace(true)}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Replace item
                </Button>
              )}
              {canReturn && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 text-xs border-orange-300 text-orange-700 hover:bg-orange-50"
                  disabled={busy || saving}
                  onClick={() => setShowReturn(true)}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Return items
                </Button>
              )}
              {order.status !== "delivered" && order.status !== "cancelled" && onDeliver && (
                <Button type="button" size="sm" className="h-9 text-xs bg-[#1faca6] hover:bg-[#17857f] text-white" disabled={busy || saving} onClick={onDeliver}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5" />}
                  Mark delivered / scan
                </Button>
              )}
            </>
          )}
          {editing && (
            <>
              <Button type="button" size="sm" className="h-9 text-xs bg-[#1faca6] hover:bg-[#17857f] text-white" disabled={saving} onClick={() => void handleSaveEdit()}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Save changes
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-9 text-xs" disabled={saving} onClick={() => setEditing(false)}>
                Cancel edit
              </Button>
            </>
          )}
          {onDelete && !editing && !addingPayment && !editingPaymentId && !showReplace && (
            <Button type="button" size="sm" variant="ghost" className="h-9 text-xs text-red-600" disabled={busy || saving} onClick={onDelete}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" className="h-9 text-xs ml-auto" disabled={busy || saving || exportingPdf} onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>

      {showReplace && order && (
        <BranchPosReplace
          order={order}
          userName={userName}
          onClose={() => setShowReplace(false)}
          onComplete={(updated) => {
            setShowReplace(false)
            onSaved?.(updated)
          }}
        />
      )}

      {showReturn && order && (
        <OrderReturn
          order={order}
          currentUser={userName}
          onClose={() => setShowReturn(false)}
          onUpdate={(updated) => {
            setShowReturn(false)
            onSaved?.(updated)
            toast({
              type: "success",
              title: isOrderReturned(updated) ? "Order fully returned" : "Return recorded",
              message: "Branch stock restored for returned items.",
            })
          }}
        />
      )}

      {showReturnPayment && order && (
        <ReturnPaymentCapture
          order={order}
          currentUser={userName}
          onClose={() => setShowReturnPayment(false)}
          onUpdate={(updated) => {
            setShowReturnPayment(false)
            onSaved?.(updated)
            toast({ type: "success", title: "Return payment recorded" })
          }}
        />
      )}
    </>
  )
}

export function BranchPosDocsList({
  kind,
  orders = [],
  quotations = [],
  onRefresh,
  onNew,
  userName = "POS",
  branchId,
  branchName = "",
}: {
  kind: DocKind
  orders?: Order[]
  quotations?: Quotation[]
  onRefresh?: () => void
  onNew?: () => void
  userName?: string
  branchId?: string
  branchName?: string
}) {
  const { toast } = useToast()
  const { confirm } = useDialog()
  const [selected, setSelected] = useState<Order | Quotation | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [creditFilter, setCreditFilter] = useState<CreditFilter>("all")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [deliverOrder, setDeliverOrder] = useState<Order | null>(null)
  const [exporting, setExporting] = useState<"range-pdf" | "range-xlsx" | "all-pdf" | "all-xlsx" | null>(null)

  const filteredOrders = useMemo(() => {
    let list = [...orders]
    if (creditFilter === "credit") list = list.filter(hasOutstandingCredit)
    if (creditFilter === "paid") list = list.filter((o) => getOrderCreditBalance(o) <= 0.004 && !orderHasAnyReturns(o))
    if (creditFilter === "returned") list = list.filter((o) => orderHasAnyReturns(o) || isOrderReturned(o))
    if (dateFrom) {
      const fromMs = new Date(`${dateFrom}T00:00:00`).getTime()
      list = list.filter((o) => new Date(o.createdAt).getTime() >= fromMs)
    }
    if (dateTo) {
      const toMs = new Date(`${dateTo}T23:59:59.999`).getTime()
      list = list.filter((o) => new Date(o.createdAt).getTime() <= toMs)
    }
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }, [orders, creditFilter, dateFrom, dateTo])

  const rows = useMemo(() => {
    if (kind === "quotation") {
      return [...quotations].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
    }
    return filteredOrders
  }, [kind, quotations, filteredOrders])

  const summary = useMemo(() => {
    if (kind !== "order") return null
    const total = filteredOrders.reduce((s, o) => s + (Number(o.total) || 0), 0)
    const paid = filteredOrders.reduce((s, o) => s + getOrderAmountPaid(o), 0)
    const debt = filteredOrders.reduce((s, o) => s + getOrderCreditBalance(o), 0)
    const creditCount = filteredOrders.filter(hasOutstandingCredit).length
    const profitSummary = summarizePosOrdersProfit(filteredOrders)
    return {
      total,
      paid,
      debt,
      count: filteredOrders.length,
      creditCount,
      companyAmount: profitSummary.companyAmount,
      profit: profitSummary.profit,
    }
  }, [kind, filteredOrders])

  const emptyLabel =
    kind === "order" ? "No orders yet — create your first order" : "No quotations yet — create your first quotation"

  async function handleDeliver(order: Order) {
    setDeliverOrder(order)
  }

  async function handleDelete(doc: Order | Quotation) {
    const number = kind === "order" ? (doc as Order).orderNumber : (doc as Quotation).quotationNumber
    const order = kind === "order" ? (doc as Order) : null
    const willRestoreStock = !!order?.inventoryDeductedAt
    const ok = await confirm({
      type: "confirm",
      title: `Delete ${kind}?`,
      message:
        kind === "order"
          ? willRestoreStock
            ? `${number} will be deleted and branch stock restored (shown in Stock history).`
            : `${number} will be deleted. Stock was not deducted yet, so inventory stays unchanged.`
          : `${number} will be permanently deleted.`,
      confirmLabel: "Delete",
    })
    if (!ok) return
    setBusyId(doc.id)
    try {
      if (kind === "order") await deleteOrder(doc.id)
      else await deleteQuotation(doc.id)
      toast({
        type: "success",
        title: `${number} deleted`,
        message: willRestoreStock ? "Branch stock restored" : undefined,
      })
      setSelected(null)
      onRefresh?.()
    } catch (err) {
      toast({ type: "error", title: "Could not delete", message: err instanceof Error ? err.message : undefined })
    } finally {
      setBusyId(null)
    }
  }

  async function exportOrders(kind: "range-pdf" | "range-xlsx" | "all-pdf" | "all-xlsx") {
    const allTime = kind.startsWith("all")
    const source = allTime ? orders : filteredOrders
    if (source.length === 0) {
      toast({ type: "error", title: "No orders to export" })
      return
    }
    setExporting(kind)
    try {
      const rows = source.map((o) => orderToPosExportRow(o, branchName))
      const meta = {
        rows,
        scopeLabel: branchName || "Branch POS",
        from: allTime ? "" : dateFrom,
        to: allTime ? "" : dateTo,
        allTime,
        exportedBy: userName,
      }
      if (kind.endsWith("pdf")) await downloadPosOrdersPdf(meta)
      else await downloadPosOrdersExcel(meta)
    } catch (err) {
      toast({
        type: "error",
        title: "Export failed",
        message: err instanceof Error ? err.message : undefined,
      })
    } finally {
      setExporting(null)
    }
  }

  async function handleAcceptQuotation(q: Quotation) {
    setBusyId(q.id)
    try {
      await saveQuotation({ ...q, status: "accepted" })
      toast({ type: "success", title: `${q.quotationNumber} accepted` })
      setSelected(null)
      onRefresh?.()
    } catch {
      toast({ type: "error", title: "Could not update quotation" })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      {summary && (
        <div className="space-y-3 mb-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <label className="text-[10px] font-semibold uppercase text-[hsl(var(--muted-foreground))]">From</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-9 rounded-md border bg-[hsl(var(--background))] px-2 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-semibold uppercase text-[hsl(var(--muted-foreground))]">To</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-9 rounded-md border bg-[hsl(var(--background))] px-2 text-sm"
              />
            </div>
            {(dateFrom || dateTo) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                onClick={() => {
                  setDateFrom("")
                  setDateTo("")
                }}
              >
                Clear dates
              </Button>
            )}
            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                disabled={!!exporting || filteredOrders.length === 0}
                onClick={() => void exportOrders("range-xlsx")}
              >
                {exporting === "range-xlsx" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
                Excel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                disabled={!!exporting || filteredOrders.length === 0}
                onClick={() => void exportOrders("range-pdf")}
              >
                {exporting === "range-pdf" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                PDF
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                disabled={!!exporting || orders.length === 0}
                onClick={() => void exportOrders("all-xlsx")}
              >
                {exporting === "all-xlsx" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
                All time Excel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 text-xs"
                disabled={!!exporting || orders.length === 0}
                onClick={() => void exportOrders("all-pdf")}
              >
                {exporting === "all-pdf" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                All time PDF
              </Button>
            </div>
            <p className="text-[11px] text-[hsl(var(--muted-foreground))] pb-2 w-full">
              Excel / PDF uses the date filter. All time exports every order at this POS.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Orders</p>
              <p className="text-base font-bold tabular-nums mt-0.5">{summary.count}</p>
            </div>
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Customer total</p>
              <p className="text-sm font-bold tabular-nums mt-0.5">{formatPkr(summary.total)}</p>
            </div>
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Owed to company</p>
              <p className="text-sm font-bold tabular-nums mt-0.5">{formatPkr(summary.companyAmount)}</p>
            </div>
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Profit</p>
              <p
                className={`text-sm font-bold tabular-nums mt-0.5 ${
                  summary.profit >= 0 ? "text-emerald-700" : "text-red-600"
                }`}
              >
                {formatPkr(summary.profit)}
              </p>
            </div>
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Paid</p>
              <p className="text-sm font-bold tabular-nums mt-0.5 text-emerald-700">{formatPkr(summary.paid)}</p>
            </div>
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">On credit / debt</p>
              <p className="text-sm font-bold tabular-nums mt-0.5 text-amber-700">{formatPkr(summary.debt)}</p>
            </div>
            <div className="rounded-lg border bg-[hsl(var(--card))] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">Credit orders</p>
              <p className="text-base font-bold tabular-nums mt-0.5 text-amber-700">{summary.creditCount}</p>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border bg-[hsl(var(--card))] overflow-hidden">
        <div className="px-4 py-3 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">{kind === "order" ? "Orders" : "Quotations"}</p>
            <p className="text-[11px] text-[hsl(var(--muted-foreground))]">
              Managed in Branch POS only — not shown in ERP CRM
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {kind === "order" && (
              <div className="flex rounded-md border overflow-hidden text-xs">
                {([
                  { id: "all" as const, label: "All" },
                  { id: "credit" as const, label: "On credit" },
                  { id: "paid" as const, label: "Paid" },
                  { id: "returned" as const, label: "Returned" },
                ]).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setCreditFilter(f.id)}
                    className={`px-3 py-1.5 cursor-pointer ${
                      creditFilter === f.id
                        ? "bg-[#1faca6] text-white"
                        : "bg-[hsl(var(--background))] text-[hsl(var(--muted-foreground))]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {onNew && (
              <Button type="button" size="sm" className="h-9 text-xs bg-[#1faca6] hover:bg-[#17857f] text-white shrink-0" onClick={onNew}>
                <Plus className="h-3.5 w-3.5" />
                {kind === "order" ? "New order" : "New quotation"}
              </Button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-[hsl(var(--muted))]/30 text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
              <tr>
                <th className="text-left px-3 py-2.5">{kind === "order" ? "Order #" : "Quotation #"}</th>
                <th className="text-left px-3 py-2.5">Client</th>
                <th className="text-left px-3 py-2.5">Status</th>
                {kind === "order" && <th className="text-left px-3 py-2.5">FBR</th>}
                <th className="text-right px-3 py-2.5">Total</th>
                {kind === "order" && <th className="text-right px-3 py-2.5">Company</th>}
                {kind === "order" && <th className="text-right px-3 py-2.5">Profit</th>}
                {kind === "order" && <th className="text-right px-3 py-2.5">Paid</th>}
                {kind === "order" && <th className="text-right px-3 py-2.5">Due</th>}
                <th className="text-left px-3 py-2.5">Date</th>
                <th className="text-right px-3 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((doc) => {
                const number =
                  kind === "order" ? (doc as Order).orderNumber : (doc as Quotation).quotationNumber
                const order = kind === "order" ? (doc as Order) : null
                const paid = order ? getOrderAmountPaid(order) : 0
                const due = order ? getOrderCreditBalance(order) : 0
                const rowBusy = busyId === doc.id
                const credit = order ? hasOutstandingCredit(order) : false
                return (
                  <tr key={doc.id} className="hover:bg-[hsl(var(--muted))]/10">
                    <td
                      className="px-3 py-2.5 font-mono text-xs text-[#1faca6] cursor-pointer"
                      onClick={() => setSelected(doc)}
                    >
                      {number}
                      {credit && (
                        <span className="ml-1 inline-flex px-1 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800">
                          CREDIT
                        </span>
                      )}
                      {order && orderHasAnyReturns(order) && (
                        <span className="ml-1 inline-flex px-1 py-0.5 rounded text-[9px] font-bold bg-orange-100 text-orange-800">
                          {isOrderReturned(order) ? "RETURNED" : "PARTIAL RETURN"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 cursor-pointer" onClick={() => setSelected(doc)}>
                      {doc.clientName || "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      {kind === "order" ? (
                        <OrderStatusBadge status={(doc as Order).status} />
                      ) : (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-medium ${
                            QUOTATION_STATUS_COLORS[(doc as Quotation).status] || ""
                          }`}
                        >
                          {QUOTATION_STATUS_LABELS[(doc as Quotation).status] || (doc as Quotation).status}
                        </span>
                      )}
                    </td>
                    {kind === "order" && order && (
                      <td className="px-3 py-2.5">
                        <FbrStatusBadge order={order} />
                      </td>
                    )}
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">{formatPkr(doc.total)}</td>
                    {kind === "order" && order && (
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatPkr(getPosOrderCompanyAmount(order))}</td>
                    )}
                    {kind === "order" && order && (
                      <td
                        className={`px-3 py-2.5 text-right tabular-nums ${
                          getPosOrderProfit(order) >= 0 ? "text-emerald-700" : "text-red-600"
                        }`}
                      >
                        {formatPkr(getPosOrderProfit(order))}
                      </td>
                    )}
                    {kind === "order" && (
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{formatPkr(paid)}</td>
                    )}
                    {kind === "order" && (
                      <td className="px-3 py-2.5 text-right tabular-nums text-amber-700">{formatPkr(due)}</td>
                    )}
                    <td className="px-3 py-2.5 text-xs text-[hsl(var(--muted-foreground))]">
                      {new Date(doc.createdAt).toLocaleString("en-PK")}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-[10px] px-2"
                          disabled={rowBusy}
                          onClick={async (e) => {
                            e.stopPropagation()
                            try {
                              if (kind === "order") await downloadInvoicePDF(doc as Order)
                              else await downloadQuotationPDF(doc as Quotation)
                              toast({
                                type: "success",
                                title: kind === "order" ? "Invoice PDF downloaded" : "Quotation PDF downloaded",
                              })
                            } catch (err) {
                              toast({
                                type: "error",
                                title: "Could not export PDF",
                                message: err instanceof Error ? err.message : undefined,
                              })
                            }
                          }}
                          title={kind === "order" ? "Download invoice PDF" : "Download quotation PDF"}
                        >
                          <FileDown className="h-3 w-3" />
                        </Button>
                        {kind === "order" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[10px] px-2"
                            disabled={rowBusy}
                            onClick={() => setSelected(doc)}
                            title="Open / edit / payment"
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                        )}
                        {kind === "order" && order && order.status === "delivered" && canReplaceOrderItem(order) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[10px] px-2 border-[#1faca6] text-[#17857f]"
                            disabled={rowBusy}
                            onClick={() => setSelected(doc)}
                            title="Replace item"
                          >
                            <RefreshCw className="h-3 w-3" />
                          </Button>
                        )}
                        {kind === "order" && order && order.status === "delivered" && canReturnOrder(order) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[10px] px-2 border-orange-300 text-orange-700"
                            disabled={rowBusy}
                            onClick={() => setSelected(doc)}
                            title="Return items or refund"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </Button>
                        )}
                        {kind === "order" && order && order.status !== "delivered" && order.status !== "cancelled" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[10px] px-2"
                            disabled={rowBusy}
                            onClick={() => void handleDeliver(order)}
                            title="Scan & deliver"
                          >
                            {rowBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Truck className="h-3 w-3" />}
                          </Button>
                        )}
                        {kind === "quotation" && (doc as Quotation).status === "draft" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-[10px] px-2"
                            disabled={rowBusy}
                            onClick={() => void handleAcceptQuotation(doc as Quotation)}
                            title="Accept"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[10px] px-2 text-red-600"
                          disabled={rowBusy}
                          onClick={() => void handleDelete(doc)}
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={kind === "order" ? 11 : 6} className="px-3 py-10 text-center text-[hsl(var(--muted-foreground))]">
                    {emptyLabel}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <DocDetailModal
          kind={kind}
          doc={selected}
          busy={busyId === selected.id}
          userName={userName}
          onClose={() => setSelected(null)}
          onDeliver={
            kind === "order" && (selected as Order).status !== "delivered"
              ? () => void handleDeliver(selected as Order)
              : undefined
          }
          onDelete={() => void handleDelete(selected)}
          onSaved={(order) => {
            setSelected(order)
            onRefresh?.()
          }}
        />
      )}

      {deliverOrder && (
        <PosDeliverScanDialog
          order={{ ...deliverOrder, branchId: deliverOrder.branchId || branchId }}
          userName={userName}
          onClose={() => setDeliverOrder(null)}
          onDelivered={(saved) => {
            setDeliverOrder(null)
            setSelected(saved)
            onRefresh?.()
          }}
        />
      )}
    </>
  )
}
