"use client"

import { useEffect, useState } from "react"
import { useToast } from "@/components/ui/toast"
import {
  createSalaryAdvance,
  deleteSalaryAdvance,
  fetchSalaryAdvances,
  sumOutstandingAdvances,
  type SalaryAdvance,
} from "@/lib/hrm-salary-advances"
import { X, Upload, Trash2 } from "lucide-react"

type StaffLike = {
  id: string
  name: string
  role: string
  currency: string
}

type Props = {
  staff: StaffLike
  givenBy: string
  onClose: () => void
  onUpdate: () => void
}

export function StaffSalaryAdvanceModal({ staff, givenBy, onClose, onUpdate }: Props) {
  const { toast } = useToast()
  const [advances, setAdvances] = useState<SalaryAdvance[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [amount, setAmount] = useState("")
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")
  const [proofFile, setProofFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    fetchSalaryAdvances(staff.id)
      .then(setAdvances)
      .catch(() => toast({ title: "Error", message: "Failed to load advances", type: "error" }))
      .finally(() => setLoading(false))
  }, [staff.id, toast])

  const outstanding = sumOutstandingAdvances(advances)
  const currency = staff.currency || "PKR"

  async function uploadProof(file: File) {
    const formData = new FormData()
    formData.append("files", file)
    formData.append("folder", "hrm-advances")
    const res = await fetch("/api/upload", { method: "POST", body: formData })
    if (!res.ok) throw new Error("Failed to upload proof")
    const data = await res.json()
    return { url: data.urls[0] as string, name: file.name }
  }

  async function handleSubmit() {
    const parsed = Number(amount)
    if (!reason.trim()) {
      toast({ title: "Missing reason", message: "Please enter why this advance is given.", type: "error" })
      return
    }
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast({ title: "Invalid amount", message: "Advance amount must be greater than zero.", type: "error" })
      return
    }

    setSaving(true)
    try {
      let proofUrl: string | undefined
      let proofName: string | undefined
      if (proofFile) {
        setUploading(true)
        const uploaded = await uploadProof(proofFile)
        proofUrl = uploaded.url
        proofName = uploaded.name
        setUploading(false)
      }

      const created = await createSalaryAdvance({
        staffId: staff.id,
        amount: parsed,
        currency,
        reason: reason.trim(),
        notes: notes.trim(),
        givenBy,
        proofUrl,
        proofName,
      })
      setAdvances((prev) => [created, ...prev])
      setAmount("")
      setReason("")
      setNotes("")
      setProofFile(null)
      toast({
        title: "Advance recorded",
        message: `${currency} ${parsed.toLocaleString()} advance added for ${staff.name}.`,
        type: "success",
      })
      onUpdate()
    } catch (error) {
      toast({
        title: "Error",
        message: error instanceof Error ? error.message : "Failed to record advance",
        type: "error",
      })
    } finally {
      setSaving(false)
      setUploading(false)
    }
  }

  async function handleDelete(advance: SalaryAdvance) {
    const message =
      advance.status === "outstanding"
        ? `Delete this advance of ${currency} ${advance.amount.toLocaleString()}? The outstanding balance will be reduced.`
        : advance.status === "recovered"
          ? `This advance was recovered in ${advance.recoveredInMonth || "payroll"}. Delete it permanently?`
          : `Remove this cancelled advance from history?`

    if (!window.confirm(message)) return

    try {
      await deleteSalaryAdvance(advance.id, givenBy)
      setAdvances((prev) => prev.filter((a) => a.id !== advance.id))
      toast({ title: "Advance deleted", type: "success" })
      onUpdate()
    } catch (error) {
      toast({
        title: "Error",
        message: error instanceof Error ? error.message : "Failed to delete advance",
        type: "error",
      })
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-md p-3" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] overflow-hidden flex flex-col max-h-[92vh] shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/[0.06] shrink-0">
          <div>
            <p className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Salary Advance</p>
            <p className="text-[12px] text-[#86868b]">{staff.name} · {staff.role}</p>
          </div>
          <button type="button" className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-4 bg-[#f5f5f7]/50">
          <div className="rounded-[16px] border border-black/[0.06] bg-white px-4 py-3">
            <p className="text-[12px] text-[#86868b]">Outstanding advance balance</p>
            <p className="text-[20px] font-semibold tracking-tight tabular-nums mt-0.5 text-[#1d1d1f]">
              {currency} {outstanding.toLocaleString()}
            </p>
            <p className="text-[11px] text-[#86868b] mt-1">
              Deducted automatically when you run payroll for this employee.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold">Give new advance</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-[#86868b]">Amount ({currency}) *</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="e.g. 10000"
                  className="w-full h-9 rounded-[12px] bg-white border-0 px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] font-medium text-[#86868b]">Reason *</label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Emergency advance"
                  className="w-full h-9 rounded-[12px] bg-white border-0 px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[12px] font-medium text-[#86868b]">Notes</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className="w-full rounded-[12px] bg-white border-0 px-3 py-2 text-[13px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                placeholder="Optional details"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[hsl(var(--muted-foreground))]">Payment proof (optional)</label>
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                className="w-full text-[11px]"
              />
            </div>
            <button
              type="button"
              className="h-9 px-3 rounded-full bg-[#007aff] text-white text-[13px] font-semibold w-full inline-flex items-center justify-center gap-1 hover:bg-[#0066d6] disabled:opacity-40 cursor-pointer"
              onClick={handleSubmit}
              disabled={saving || uploading}
            >
              <Upload className="h-3 w-3" />
              {saving || uploading ? "Saving..." : "Record Advance"}
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold">Advance history</p>
            {loading ? (
              <p className="text-[11px] text-[hsl(var(--muted-foreground))]">Loading...</p>
            ) : advances.length === 0 ? (
              <p className="text-[11px] text-[hsl(var(--muted-foreground))]">No advances recorded yet.</p>
            ) : (
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {advances.map((advance) => (
                  <div key={advance.id} className="rounded-[12px] border border-black/[0.06] bg-white px-3 py-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{advance.reason}</p>
                        <p className="text-[hsl(var(--muted-foreground))] mt-0.5">
                          {currency} {advance.amount.toLocaleString()} · {new Date(advance.givenAt).toLocaleString()}
                        </p>
                        <p className="text-[hsl(var(--muted-foreground))]">By {advance.givenBy}</p>
                        {advance.recoveredInMonth && (
                          <p className="text-[hsl(var(--muted-foreground))] mt-1">Recovered in {advance.recoveredInMonth}</p>
                        )}
                      </div>
                      <span className="shrink-0 text-[10px] capitalize text-[hsl(var(--muted-foreground))]">
                        {advance.status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1.5">
                      <div>
                        {advance.proofUrl && (
                          <a
                            href={advance.proofUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                          >
                            View proof
                          </a>
                        )}
                      </div>
                      <button
                        type="button"
                        className="text-[11px] text-[hsl(var(--muted-foreground))] underline cursor-pointer inline-flex items-center gap-1"
                        onClick={() => handleDelete(advance)}
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
