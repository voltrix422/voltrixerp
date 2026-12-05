"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react"
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Camera,
  Check,
  ImageIcon,
  Loader2,
  Package,
  Plus,
  Search,
  Truck,
  X,
  XCircle,
} from "lucide-react"
import { useToast } from "@/components/ui/toast"
import {
  createAfterSaleItemIn,
  createAfterSaleItemOut,
  listAfterSaleItemMovements,
  type AfterSaleDisposition,
  type AfterSaleItemCondition,
  type AfterSaleItemMovement,
} from "@/lib/after-sale-items"
import { parseProductQrPayload } from "@/lib/parse-product-qr"
import { uploadFiles } from "@/lib/upload"

function extractSerial(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  try {
    const parsed = parseProductQrPayload(trimmed)
    if (parsed.serialNumber?.trim()) return parsed.serialNumber.trim()
  } catch {
    // plain
  }
  return trimmed.split(/[\s,;]+/)[0]?.trim() ?? trimmed
}

const CONDITION_LABELS: Record<string, string> = {
  good: "Good",
  faulty: "Faulty / damaged",
  unknown: "Unknown",
}

const DISPOSITION_LABELS: Record<string, string> = {
  returned_to_customer: "Dispatched to client",
  not_serviceable: "Not serviceable",
  replaced: "Replaced unit issued",
  to_faulty: "Moved to faulty",
  scrap: "Scrapped",
}

const OUT_OPTIONS: Array<{
  value: Exclude<AfterSaleDisposition, "">
  title: string
  description: string
  icon: typeof Truck
}> = [
  {
    value: "returned_to_customer",
    title: "Dispatch to client",
    description: "Return the battery to the customer",
    icon: Truck,
  },
  {
    value: "not_serviceable",
    title: "Not serviceable",
    description: "Move to not-serviceable stock",
    icon: XCircle,
  },
]

function formatWhen(iso: string) {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
}

type LocalPhoto = { file: File; preview: string }

function PhotoRemarkBlock({
  label,
  remark,
  onRemarkChange,
  photos,
  onAddFiles,
  onRemovePhoto,
  remarkPlaceholder,
}: {
  label: string
  remark: string
  onRemarkChange: (v: string) => void
  photos: LocalPhoto[]
  onAddFiles: (files: FileList | null) => void
  onRemovePhoto: (index: number) => void
  remarkPlaceholder: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 p-2 space-y-1.5">
      <p className="text-[11px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {photos.map((p, i) => (
          <div key={`${p.preview}-${i}`} className="relative h-11 w-11 rounded-[8px] overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.preview} alt="" className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => onRemovePhoto(i)}
              className="absolute top-0 right-0 h-4 w-4 rounded-full bg-black/60 text-white flex items-center justify-center"
              aria-label="Remove photo"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="h-11 w-11 rounded-[8px] bg-white dark:bg-white/10 flex flex-col items-center justify-center gap-0 text-[#86868b] hover:bg-[#ececef] cursor-pointer"
        >
          <Camera className="h-3.5 w-3.5" />
          <span className="text-[8px]">Upload</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            onAddFiles(e.target.files)
            e.target.value = ""
          }}
        />
      </div>
      <textarea
        value={remark}
        onChange={(e) => onRemarkChange(e.target.value)}
        rows={1}
        placeholder={remarkPlaceholder}
        className="w-full rounded-[8px] bg-white dark:bg-white/5 border-0 px-2 py-1.5 text-[11px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
      />
    </div>
  )
}

function PhotoThumbs({ urls, label }: { urls: string[]; label: string }) {
  if (urls.length === 0) return null
  return (
    <div className="mt-1.5">
      <p className="text-[10px] uppercase tracking-wide text-[hsl(var(--muted-foreground))] mb-1">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {urls.map((url) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noreferrer"
            className="h-12 w-12 rounded-[10px] overflow-hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" className="h-full w-full object-cover" />
          </a>
        ))}
      </div>
    </div>
  )
}

export function AfterSaleItemPanel({
  actorName,
  tickets,
  lockTicketId,
  lockTicketNumber,
  lockCustomerName,
  lockCustomerPhone,
  compact,
}: {
  actorName: string
  tickets: Array<{ id: string; ticketNumber: string; customerName: string; customerPhone?: string | null }>
  lockTicketId?: string
  lockTicketNumber?: string
  lockCustomerName?: string
  lockCustomerPhone?: string
  compact?: boolean
}) {
  const { toast } = useToast()
  const [rows, setRows] = useState<AfterSaleItemMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<"all" | "held" | "in" | "out">("all")
  const [showIn, setShowIn] = useState(false)
  const [showOut, setShowOut] = useState<AfterSaleItemMovement | null>(null)
  const [saving, setSaving] = useState(false)

  const [serial, setSerial] = useState("")
  const [productName, setProductName] = useState("")
  const [model, setModel] = useState("")
  const [condition, setCondition] = useState<AfterSaleItemCondition>("faulty")
  const [customerName, setCustomerName] = useState(lockCustomerName || "")
  const [customerPhone, setCustomerPhone] = useState(lockCustomerPhone || "")
  const [ticketId, setTicketId] = useState(lockTicketId || "")
  const [notes, setNotes] = useState("")
  const [beforeRemark, setBeforeRemark] = useState("")
  const [afterRemark, setAfterRemark] = useState("")
  const [beforePhotos, setBeforePhotos] = useState<LocalPhoto[]>([])
  const [afterPhotos, setAfterPhotos] = useState<LocalPhoto[]>([])

  const [outDisposition, setOutDisposition] = useState<Exclude<AfterSaleDisposition, "">>("returned_to_customer")
  const [outSerial, setOutSerial] = useState("")
  const [outAfterRemark, setOutAfterRemark] = useState("")
  const [outAfterPhotos, setOutAfterPhotos] = useState<LocalPhoto[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await listAfterSaleItemMovements(
        lockTicketId ? { ticketId: lockTicketId } : undefined,
      )
      setRows(data)
    } catch (err) {
      toast({
        title: "Could not load items",
        message: err instanceof Error ? err.message : "Try again",
        type: "error",
      })
    } finally {
      setLoading(false)
    }
  }, [lockTicketId, toast])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (lockTicketId) setTicketId(lockTicketId)
    if (lockCustomerName) setCustomerName(lockCustomerName)
    if (lockCustomerPhone) setCustomerPhone(lockCustomerPhone)
  }, [lockTicketId, lockCustomerName, lockCustomerPhone])

  const held = useMemo(
    () => rows.filter((r) => r.movementType === "in" && r.status === "held"),
    [rows],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter === "held" && !(r.movementType === "in" && r.status === "held")) return false
      if (filter === "in" && r.movementType !== "in") return false
      if (filter === "out" && r.movementType !== "out") return false
      if (!q) return true
      return (
        r.serialNumber.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q) ||
        r.model.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        (r.ticketNumber || "").toLowerCase().includes(q) ||
        (r.outSerialNumber || "").toLowerCase().includes(q) ||
        r.beforeRemark.toLowerCase().includes(q) ||
        r.afterRemark.toLowerCase().includes(q)
      )
    })
  }, [rows, search, filter])

  function revokePhotos(list: LocalPhoto[]) {
    for (const p of list) URL.revokeObjectURL(p.preview)
  }

  function addPhotos(
    files: FileList | null,
    setter: Dispatch<SetStateAction<LocalPhoto[]>>,
  ) {
    if (!files?.length) return
    const next: LocalPhoto[] = Array.from(files)
      .filter((f) => f.type.startsWith("image/"))
      .map((file) => ({ file, preview: URL.createObjectURL(file) }))
    if (next.length === 0) return
    setter((prev) => [...prev, ...next].slice(0, 6))
  }

  function removePhoto(
    index: number,
    setter: Dispatch<SetStateAction<LocalPhoto[]>>,
  ) {
    setter((prev) => {
      const copy = [...prev]
      const [removed] = copy.splice(index, 1)
      if (removed) URL.revokeObjectURL(removed.preview)
      return copy
    })
  }

  function resetInForm() {
    setSerial("")
    setProductName("")
    setModel("")
    setCondition("faulty")
    setNotes("")
    setBeforeRemark("")
    setAfterRemark("")
    revokePhotos(beforePhotos)
    revokePhotos(afterPhotos)
    setBeforePhotos([])
    setAfterPhotos([])
    if (!lockTicketId) {
      setTicketId("")
      setCustomerName("")
      setCustomerPhone("")
    }
    setShowIn(false)
  }

  function resetOutForm() {
    revokePhotos(outAfterPhotos)
    setOutAfterPhotos([])
    setOutAfterRemark("")
    setOutSerial("")
    setOutDisposition("returned_to_customer")
    setShowOut(null)
  }

  async function submitIn(e: React.FormEvent) {
    e.preventDefault()
    const sn = extractSerial(serial)
    if (!sn) {
      toast({ title: "Serial required", message: "Scan or type the battery serial.", type: "error" })
      return
    }
    setSaving(true)
    try {
      const ticket = tickets.find((t) => t.id === ticketId)
      const [beforePhotoUrls, afterPhotoUrls] = await Promise.all([
        beforePhotos.length ? uploadFiles(beforePhotos.map((p) => p.file), "after-sale-items") : Promise.resolve([] as string[]),
        afterPhotos.length ? uploadFiles(afterPhotos.map((p) => p.file), "after-sale-items") : Promise.resolve([] as string[]),
      ])
      await createAfterSaleItemIn({
        serialNumber: sn,
        productName: productName.trim(),
        model: model.trim(),
        condition,
        customerName: customerName.trim() || ticket?.customerName || "",
        customerPhone: customerPhone.trim() || ticket?.customerPhone || undefined,
        ticketId: ticketId || undefined,
        ticketNumber: ticket?.ticketNumber || lockTicketNumber,
        notes: notes.trim(),
        beforeRemark: beforeRemark.trim(),
        afterRemark: afterRemark.trim(),
        beforePhotoUrls,
        afterPhotoUrls,
        createdBy: actorName,
      })
      toast({ title: "Item In recorded", message: `${sn} is now held in after-sale.`, type: "success" })
      resetInForm()
      await load()
    } catch (err) {
      toast({
        title: "Item In failed",
        message: err instanceof Error ? err.message : "Try again",
        type: "error",
      })
    } finally {
      setSaving(false)
    }
  }

  async function submitOut(e: React.FormEvent) {
    e.preventDefault()
    if (!showOut) return
    setSaving(true)
    try {
      const afterPhotoUrls = outAfterPhotos.length
        ? await uploadFiles(outAfterPhotos.map((p) => p.file), "after-sale-items")
        : []
      await createAfterSaleItemOut({
        linkedInId: showOut.id,
        disposition: outDisposition,
        outSerialNumber: extractSerial(outSerial) || undefined,
        afterRemark: outAfterRemark.trim(),
        notes: outAfterRemark.trim(),
        afterPhotoUrls,
        createdBy: actorName,
      })
      toast({
        title: "Item Out recorded",
        message: `${showOut.serialNumber} released (${DISPOSITION_LABELS[outDisposition]}).`,
        type: "success",
      })
      resetOutForm()
      await load()
    } catch (err) {
      toast({
        title: "Item Out failed",
        message: err instanceof Error ? err.message : "Try again",
        type: "error",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={compact ? "space-y-3" : "space-y-5"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!compact && (
            <>
              <h2 className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                Item In / Out
              </h2>
              <p className="text-[12px] text-[#86868b] mt-0.5">
                Log batteries that arrive for service, then release them when work is done.
              </p>
            </>
          )}
          {compact && (
            <p className="text-[13px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
              Battery custody
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="h-8 px-3.5 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#0066d6] cursor-pointer"
            onClick={() => setShowIn(true)}
          >
            <ArrowDownToLine className="h-3.5 w-3.5" /> Item In
          </button>
        </div>
      </div>

      {!compact && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-3.5 py-3">
            <p className="text-[11px] font-medium text-[#86868b]">Held now</p>
            <p className="text-[26px] font-semibold tabular-nums tracking-tight leading-none mt-1 text-[#ff9f0a]">{held.length}</p>
          </div>
          <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-3.5 py-3">
            <p className="text-[11px] font-medium text-[#86868b]">Item In</p>
            <p className="text-[26px] font-semibold tabular-nums tracking-tight leading-none mt-1 text-[#34c759]">
              {rows.filter((r) => r.movementType === "in").length}
            </p>
          </div>
          <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-3.5 py-3 col-span-2 sm:col-span-1">
            <p className="text-[11px] font-medium text-[#86868b]">Item Out</p>
            <p className="text-[26px] font-semibold tabular-nums tracking-tight leading-none mt-1 text-[#007aff]">
              {rows.filter((r) => r.movementType === "out").length}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 items-center rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-2.5 py-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search serial, product, customer…"
            className="w-full h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 pl-9 pr-3 text-[12px] text-[#1d1d1f] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
          />
        </div>
        <div className="inline-flex rounded-full bg-[#e8e8ed] dark:bg-white/10 p-0.5 text-[12px] font-semibold">
          {([
            ["all", "All"],
            ["held", "Held"],
            ["in", "In"],
            ["out", "Out"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`h-7 px-3 rounded-full cursor-pointer ${
                filter === key
                  ? "bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-[#6e6e73] hover:text-[#1d1d1f]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-[hsl(var(--muted-foreground))]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] py-10 text-center">
          <Package className="h-7 w-7 mx-auto text-[#86868b] mb-2" />
          <p className="text-[14px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">No movements yet</p>
          <p className="text-[12px] text-[#86868b] mt-1">Use Item In when a battery arrives for service.</p>
        </div>
      ) : (
        <div className="rounded-[16px] border border-black/[0.06] overflow-hidden divide-y divide-black/[0.05] bg-white dark:bg-[hsl(var(--card))]">
          {filtered.map((row) => {
            const isIn = row.movementType === "in"
            const isHeld = isIn && row.status === "held"
            return (
              <div
                key={row.id}
                className="flex flex-wrap items-start gap-3 px-3 py-3 hover:bg-[#f5f5f7] dark:hover:bg-white/5"
              >
                <div
                  className={`mt-0.5 h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                    isIn ? "bg-[#34c759]/15 text-[#248a3d]" : "bg-[#007aff]/12 text-[#007aff]"
                  }`}
                >
                  {isIn ? <ArrowDownToLine className="h-4 w-4" /> : <ArrowUpFromLine className="h-4 w-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                      {isIn ? "IN" : "OUT"} · {row.serialNumber}
                    </span>
                    {isHeld && (
                      <span className="h-5 px-2 rounded-full text-[10px] font-semibold bg-[#ff9f0a]/15 text-[#c77d0a] inline-flex items-center">
                        Held
                      </span>
                    )}
                    {!isIn && row.disposition && (
                      <span className="h-5 px-2 rounded-full text-[10px] font-medium bg-black/[0.06] text-[#6e6e73] inline-flex items-center">
                        {DISPOSITION_LABELS[row.disposition] || row.disposition}
                      </span>
                    )}
                    {(row.photos.before.length > 0 || row.photos.after.length > 0) && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-[#86868b]">
                        <ImageIcon className="h-3 w-3" />
                        {row.photos.before.length + row.photos.after.length}
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-[#86868b] mt-0.5 truncate">
                    {[row.productName || row.model, row.customerName, row.ticketNumber]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </p>
                  {row.beforeRemark && (
                    <p className="text-[12px] text-[#1d1d1f] mt-1">
                      <span className="text-[#86868b]">Before:</span> {row.beforeRemark}
                    </p>
                  )}
                  {row.afterRemark && (
                    <p className="text-[12px] text-[#1d1d1f] mt-0.5">
                      <span className="text-[#86868b]">After:</span> {row.afterRemark}
                    </p>
                  )}
                  {!isIn && row.outSerialNumber && row.outSerialNumber !== row.serialNumber && (
                    <p className="text-[12px] text-[#1d1d1f] mt-0.5">Out SN: {row.outSerialNumber}</p>
                  )}
                  <PhotoThumbs urls={row.photos.before} label="Before" />
                  <PhotoThumbs urls={row.photos.after} label="After" />
                  <p className="text-[11px] text-[#86868b] mt-1">
                    {formatWhen(row.createdAt)}
                    {row.createdBy ? ` · ${row.createdBy}` : ""}
                  </p>
                </div>
                {isHeld && (
                  <button
                    type="button"
                    className="h-7 px-3 rounded-full bg-[#007aff] text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[#0066d6] cursor-pointer"
                    onClick={() => {
                      setShowOut(row)
                      setOutSerial(row.serialNumber)
                      setOutDisposition("returned_to_customer")
                      setOutAfterRemark(row.afterRemark || "")
                      revokePhotos(outAfterPhotos)
                      setOutAfterPhotos([])
                    }}
                  >
                    <ArrowUpFromLine className="h-3 w-3" /> Item Out
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {showIn && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-md p-0 sm:p-4"
          onClick={resetInForm}
        >
          <div
            className="w-full sm:max-w-md rounded-t-[22px] sm:rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] max-h-[92vh] overflow-hidden flex flex-col shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-black/[0.06]">
              <div className="flex items-center gap-1.5">
                <ArrowDownToLine className="h-4 w-4 text-[#007aff]" />
                <p className="text-[13px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Item In</p>
              </div>
              <button type="button" className="h-7 w-7 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={resetInForm}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={submitIn} className="overflow-y-auto p-3 space-y-2">
              <div>
                <label className="text-[11px] font-medium text-[#86868b]">Serial *</label>
                <input
                  value={serial}
                  onChange={(e) => setSerial(e.target.value)}
                  onBlur={() => setSerial(extractSerial(serial))}
                  required
                  placeholder="Scan or type serial"
                  className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="text-[11px] font-medium text-[#86868b]">Product</label>
                  <input
                    value={productName}
                    onChange={(e) => setProductName(e.target.value)}
                    placeholder="Battery name"
                    className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#86868b]">Model</label>
                  <input
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="Model code"
                    className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-[#86868b]">Condition</label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as AfterSaleItemCondition)}
                    className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none"
                  >
                    <option value="faulty">{CONDITION_LABELS.faulty}</option>
                    <option value="good">{CONDITION_LABELS.good}</option>
                    <option value="unknown">{CONDITION_LABELS.unknown}</option>
                  </select>
                </div>
                {!lockTicketId ? (
                  <div>
                    <label className="text-[11px] font-medium text-[#86868b]">Link case</label>
                    <select
                      value={ticketId}
                      onChange={(e) => {
                        const id = e.target.value
                        setTicketId(id)
                        const t = tickets.find((x) => x.id === id)
                        if (t) {
                          setCustomerName(t.customerName)
                          setCustomerPhone(t.customerPhone || "")
                        }
                      }}
                      className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none"
                    >
                      <option value="">No case</option>
                      {tickets.slice(0, 80).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.ticketNumber} — {t.customerName}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="text-[11px] font-medium text-[#86868b]">Phone</label>
                    <input
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                    />
                  </div>
                )}
                <div>
                  <label className="text-[11px] font-medium text-[#86868b]">Customer</label>
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                  />
                </div>
                {!lockTicketId && (
                  <div>
                    <label className="text-[11px] font-medium text-[#86868b]">Phone</label>
                    <input
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="mt-0.5 w-full h-8 rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <PhotoRemarkBlock
                  label="Before"
                  remark={beforeRemark}
                  onRemarkChange={setBeforeRemark}
                  photos={beforePhotos}
                  onAddFiles={(files) => addPhotos(files, setBeforePhotos)}
                  onRemovePhoto={(i) => removePhoto(i, setBeforePhotos)}
                  remarkPlaceholder="Arrival / damage…"
                />
                <PhotoRemarkBlock
                  label="After"
                  remark={afterRemark}
                  onRemarkChange={setAfterRemark}
                  photos={afterPhotos}
                  onAddFiles={(files) => addPhotos(files, setAfterPhotos)}
                  onRemovePhoto={(i) => removePhoto(i, setAfterPhotos)}
                  remarkPlaceholder="After inspection…"
                />
              </div>

              <div>
                <label className="text-[11px] font-medium text-[#86868b]">Other notes</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={1}
                  placeholder="Accessories, extras…"
                  className="mt-0.5 w-full rounded-[10px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-2.5 py-1.5 text-[12px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full h-8 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#0066d6] disabled:opacity-50 cursor-pointer"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Record Item In
              </button>
            </form>
          </div>
        </div>
      )}

      {showOut && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-md p-0 sm:p-4"
          onClick={resetOutForm}
        >
          <div
            className="w-full sm:max-w-md rounded-t-[22px] sm:rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] max-h-[92vh] overflow-hidden flex flex-col shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-black/[0.06]">
              <div className="flex items-center gap-2">
                <ArrowUpFromLine className="h-4 w-4 text-[#007aff]" />
                <p className="text-[15px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Item Out · {showOut.serialNumber}</p>
              </div>
              <button type="button" className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={resetOutForm}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={submitOut} className="overflow-y-auto p-4 space-y-3">
              <div className="space-y-2">
                <p className="text-[12px] font-medium text-[#86868b]">Choose outcome *</p>
                <div className="grid grid-cols-1 gap-2">
                  {OUT_OPTIONS.map((opt) => {
                    const selected = outDisposition === opt.value
                    const Icon = opt.icon
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setOutDisposition(opt.value)}
                        className={`flex items-start gap-3 rounded-[14px] px-3 py-3 text-left cursor-pointer ${
                          selected
                            ? "bg-[#007aff]/10 ring-1 ring-[#007aff]/30"
                            : "bg-[#f5f5f7] hover:bg-[#ececef]"
                        }`}
                      >
                        <div
                          className={`mt-0.5 h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${
                            selected
                              ? "bg-[#007aff] text-white"
                              : "bg-white text-[#86868b]"
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))] flex items-center gap-1.5">
                            {opt.title}
                            {selected && <Check className="h-3.5 w-3.5 text-[#007aff]" />}
                          </p>
                          <p className="text-[11px] text-[#86868b] mt-0.5">
                            {opt.description}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <label className="text-[12px] font-medium text-[#86868b]">
                  Outgoing serial
                </label>
                <input
                  value={outSerial}
                  onChange={(e) => setOutSerial(e.target.value)}
                  onBlur={() => setOutSerial(extractSerial(outSerial))}
                  placeholder={showOut.serialNumber}
                  className="mt-1 w-full h-10 rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>

              <PhotoRemarkBlock
                label="After"
                remark={outAfterRemark}
                onRemarkChange={setOutAfterRemark}
                photos={outAfterPhotos}
                onAddFiles={(files) => addPhotos(files, setOutAfterPhotos)}
                onRemovePhoto={(i) => removePhoto(i, setOutAfterPhotos)}
                remarkPlaceholder="Final condition, packing notes…"
              />

              <button
                type="submit"
                disabled={saving}
                className="w-full h-10 rounded-full bg-[#007aff] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#0066d6] disabled:opacity-50 cursor-pointer"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUpFromLine className="h-4 w-4" />}
                Record Item Out
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
