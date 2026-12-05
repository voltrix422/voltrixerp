"use client"
import { useState, useEffect } from "react"
import { useAuth } from "@/components/auth-provider"
import {
  Plus,
  X,
  Search,
  Trash2,
  Ticket,
  Phone,
  Mail,
  Download,
  Wrench,
} from "lucide-react"
import { getTicketWorkflow, saveTicketWorkflow, type TicketWorkflow } from "@/lib/ticket-workflow"
import { generateTicketReportPDF } from "@/lib/generate-ticket-report"
import { AfterSaleItemPanel } from "@/components/tickets/after-sale-item-panel"

interface Ticket {
  id: string
  ticketNumber: string
  customerName: string
  customerEmail: string
  customerPhone?: string
  subject: string
  description: string
  status: "open" | "in_progress" | "resolved" | "closed"
  priority: "low" | "medium" | "high" | "urgent"
  assignedTo?: string
  resolution?: string
  createdAt: string
  updatedAt: string
  closedAt?: string
  createdBy?: string
}

const STATUS_LABELS: Record<Ticket["status"], string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
  closed: "Closed",
}

const PRIORITY_LABELS: Record<Ticket["priority"], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
}

const DIAGNOSIS_STAGES = [
  "Stage 1: Verify customer issue details and symptoms",
  "Stage 2: Check power/battery connections and basic health",
  "Stage 3: Run controller/BMS diagnostic checks",
  "Stage 4: Validate charging/discharging cycle behavior",
  "Stage 5: Perform final operational confirmation test",
]

export function TicketsManager() {
  const { user } = useAuth()
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [viewTicket, setViewTicket] = useState<Ticket | null>(null)
  const [editingTicket, setEditingTicket] = useState<Ticket | null>(null)
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState("All")
  const [filterPriority, setFilterPriority] = useState("All")
  const [workflow, setWorkflow] = useState<TicketWorkflow | null>(null)
  const [savingWorkflow, setSavingWorkflow] = useState(false)
  const [detailTab, setDetailTab] = useState<"work" | "items">("work")

  const [customerName, setCustomerName] = useState("")
  const [customerEmail, setCustomerEmail] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  const [subject, setSubject] = useState("")
  const [description, setDescription] = useState("")
  const [priority, setPriority] = useState<Ticket["priority"]>("medium")

  useEffect(() => {
    async function init() {
      try {
        const res = await fetch("/api/db/tickets")
        const ticketsData = await res.json()
        setTickets(Array.isArray(ticketsData) ? ticketsData : [])
      } catch (error) {
        console.error("Failed to load tickets:", error)
      } finally {
        setLoading(false)
      }
    }
    init()
  }, [])

  useEffect(() => {
    async function loadWorkflow() {
      if (!viewTicket) {
        setWorkflow(null)
        return
      }
      const w = await getTicketWorkflow(viewTicket.id)
      setWorkflow(w)
      setDetailTab("work")
    }
    loadWorkflow()
  }, [viewTicket?.id])

  const filtered = tickets.filter((t) => {
    const q = search.toLowerCase()
    const matchSearch =
      !search ||
      t.ticketNumber.toLowerCase().includes(q) ||
      t.customerName.toLowerCase().includes(q) ||
      t.customerEmail.toLowerCase().includes(q) ||
      t.subject.toLowerCase().includes(q)
    const matchStatus = filterStatus === "All" || t.status === filterStatus
    const matchPriority = filterPriority === "All" || t.priority === filterPriority
    return matchSearch && matchStatus && matchPriority
  })

  function openEditForm(ticket: Ticket) {
    setEditingTicket(ticket)
    setCustomerName(ticket.customerName)
    setCustomerEmail(ticket.customerEmail)
    setCustomerPhone(ticket.customerPhone || "")
    setSubject(ticket.subject)
    setDescription(ticket.description)
    setPriority(ticket.priority)
    setShowForm(true)
    setViewTicket(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!customerName || !customerEmail || !subject || !description) return
    setSaving(true)

    try {
      if (editingTicket) {
        const res = await fetch("/api/db/tickets", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: editingTicket.id,
            customerName,
            customerEmail,
            customerPhone,
            subject,
            description,
            priority,
            status: editingTicket.status,
            assignedTo: editingTicket.assignedTo,
            resolution: editingTicket.resolution,
          }),
        })
        if (!res.ok) throw new Error("Failed to update case")
        const updated = await res.json()
        setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
      } else {
        const res = await fetch("/api/db/tickets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerName,
            customerEmail,
            customerPhone,
            subject,
            description,
            priority,
            createdBy: user?.name || "Unknown",
          }),
        })
        if (!res.ok) throw new Error("Failed to create case")
        const newTicket = await res.json()
        setTickets((prev) => [newTicket, ...prev])
      }
      resetForm()
    } catch (error) {
      console.error("Error saving ticket:", error)
      alert("Failed to save case. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  function resetForm() {
    setCustomerName("")
    setCustomerEmail("")
    setCustomerPhone("")
    setSubject("")
    setDescription("")
    setPriority("medium")
    setShowForm(false)
    setEditingTicket(null)
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this after-sale case?")) return
    try {
      await fetch("/api/db/tickets", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      })
      setTickets((prev) => prev.filter((t) => t.id !== id))
      if (viewTicket?.id === id) setViewTicket(null)
    } catch (error) {
      console.error("Failed to delete ticket:", error)
    }
  }

  async function handleStatusChange(ticket: Ticket, newStatus: Ticket["status"]) {
    try {
      const res = await fetch("/api/db/tickets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: ticket.id,
          customerName: ticket.customerName,
          customerEmail: ticket.customerEmail,
          customerPhone: ticket.customerPhone,
          subject: ticket.subject,
          description: ticket.description,
          priority: ticket.priority,
          status: newStatus,
          assignedTo: ticket.assignedTo,
          resolution: ticket.resolution,
        }),
      })
      const updated = await res.json()
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
      if (viewTicket?.id === updated.id) setViewTicket(updated)
    } catch (error) {
      console.error("Failed to update ticket status:", error)
    }
  }

  async function handleResolutionChange(ticket: Ticket, resolution: string) {
    try {
      const res = await fetch("/api/db/tickets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: ticket.id,
          customerName: ticket.customerName,
          customerEmail: ticket.customerEmail,
          customerPhone: ticket.customerPhone,
          subject: ticket.subject,
          description: ticket.description,
          priority: ticket.priority,
          status: ticket.status,
          assignedTo: ticket.assignedTo,
          resolution,
        }),
      })
      const updated = await res.json()
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
      if (viewTicket?.id === updated.id) setViewTicket(updated)
    } catch (error) {
      console.error("Failed to update ticket resolution:", error)
    }
  }

  async function saveWorkflowDraft(next: TicketWorkflow) {
    setSavingWorkflow(true)
    try {
      const ok = await saveTicketWorkflow(next)
      if (!ok) throw new Error("Failed to save workflow")
      setWorkflow(next)
    } catch (error) {
      console.error("Failed to save workflow:", error)
      alert("Failed to save workflow.")
    } finally {
      setSavingWorkflow(false)
    }
  }

  async function updateTicketStatus(ticket: Ticket, status: Ticket["status"]) {
    const res = await fetch("/api/db/tickets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: ticket.id,
        customerName: ticket.customerName,
        customerEmail: ticket.customerEmail,
        customerPhone: ticket.customerPhone,
        subject: ticket.subject,
        description: ticket.description,
        priority: ticket.priority,
        status,
        assignedTo: ticket.assignedTo,
        resolution: ticket.resolution,
      }),
    })
    if (!res.ok) throw new Error("Failed to update case status")
    const updated = await res.json()
    setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
    setViewTicket(updated)
    return updated as Ticket
  }

  async function closeTicketAndDownloadReport(ticket: Ticket, finalResolution: string) {
    const supportEngineerName = prompt("Enter support engineer name for report:", user?.name || "") || ""
    const updated = (await fetch("/api/db/tickets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: ticket.id,
        customerName: ticket.customerName,
        customerEmail: ticket.customerEmail,
        customerPhone: ticket.customerPhone,
        subject: ticket.subject,
        description: ticket.description,
        priority: ticket.priority,
        status: "closed",
        assignedTo: ticket.assignedTo,
        resolution: finalResolution,
      }),
    }).then((r) => r.json())) as Ticket

    setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
    setViewTicket(updated)

    if (!workflow) return
    const blob = await generateTicketReportPDF({ ...updated, supportEngineerName }, workflow)
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `After-Sale-Report-${updated.ticketNumber}.pdf`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const openCount = tickets.filter((t) => t.status === "open").length
  const inProgressCount = tickets.filter((t) => t.status === "in_progress").length
  const resolvedCount = tickets.filter((t) => t.status === "resolved").length
  const closedCount = tickets.filter((t) => t.status === "closed").length

  const formatDate = (dateString: string) => {
    if (!dateString) return "N/A"
    const date = new Date(dateString)
    if (isNaN(date.getTime())) return "N/A"
    return (
      date.toLocaleDateString() +
      " " +
      date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    )
  }

  const statusChip: Record<Ticket["status"], string> = {
    open: "bg-[#007aff]/12 text-[#007aff]",
    in_progress: "bg-[#ff9f0a]/15 text-[#c77d0a]",
    resolved: "bg-[#34c759]/15 text-[#248a3d]",
    closed: "bg-black/[0.06] text-[#6e6e73]",
  }
  const priorityChip: Record<Ticket["priority"], string> = {
    low: "bg-[#34c759]/15 text-[#248a3d]",
    medium: "bg-[#007aff]/12 text-[#007aff]",
    high: "bg-[#ff9f0a]/15 text-[#c77d0a]",
    urgent: "bg-[#ff3b30]/12 text-[#ff3b30]",
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
            Service cases
          </h2>
          <p className="text-[12px] text-[#86868b]">Diagnose, escalate, and close with a report.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="h-8 px-3.5 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#0066d6] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> New case
        </button>
      </div>

      {tickets.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[
            { label: "Open", value: openCount, status: "open", color: "text-[#007aff]" },
            { label: "In progress", value: inProgressCount, status: "in_progress", color: "text-[#ff9f0a]" },
            { label: "Resolved", value: resolvedCount, status: "resolved", color: "text-[#34c759]" },
            { label: "Closed", value: closedCount, status: "closed", color: "text-[#86868b]" },
          ].map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setFilterStatus(filterStatus === s.status ? "All" : s.status)}
              className={`rounded-[16px] border bg-white dark:bg-[hsl(var(--card))] px-3.5 py-3 text-left cursor-pointer transition-all ${
                filterStatus === s.status
                  ? "border-[#007aff]/40 shadow-[0_1px_4px_rgba(0,122,255,0.12)]"
                  : "border-black/[0.06] hover:border-black/10"
              }`}
            >
              <p className="text-[11px] font-medium text-[#86868b]">{s.label}</p>
              <p className={`text-[26px] font-semibold tabular-nums tracking-tight leading-none mt-1 ${s.color}`}>
                {s.value}
              </p>
            </button>
          ))}
        </div>
      )}

      {tickets.length > 0 && (
        <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-2.5 py-2 flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search case #, customer, subject…"
              className="w-full h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 pl-9 pr-3 text-[12px] text-[#1d1d1f] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
            />
          </div>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[12px] text-[#1d1d1f] focus:outline-none"
          >
            <option value="All">All status</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
          <select
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className="h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[12px] text-[#1d1d1f] focus:outline-none"
          >
            <option value="All">All priority</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
          {(search || filterStatus !== "All" || filterPriority !== "All") && (
            <button
              type="button"
              onClick={() => {
                setSearch("")
                setFilterStatus("All")
                setFilterPriority("All")
              }}
              className="h-8 px-3 text-[12px] rounded-full text-[#86868b] hover:bg-[#f5f5f7] cursor-pointer"
            >
              Clear
            </button>
          )}
          <span className="text-[11px] text-[#86868b] ml-auto tabular-nums">
            {filtered.length} of {tickets.length}
          </span>
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-[13px] text-[#86868b]">Loading…</div>
      ) : tickets.length === 0 ? (
        <div className="text-center py-16 rounded-[18px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))]">
          <div className="h-12 w-12 rounded-full bg-[#007aff]/12 flex items-center justify-center mx-auto mb-3">
            <Wrench className="h-5 w-5 text-[#007aff]" />
          </div>
          <p className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
            No after-sale cases yet
          </p>
          <p className="text-[12px] text-[#86868b] mt-1">Create a case when a customer reports an issue.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-10 text-[12px] text-[#86868b] rounded-[16px] border border-black/[0.06] bg-white">
          No cases match your filters.
        </div>
      ) : (
        <div className="rounded-[18px] border border-black/[0.06] overflow-hidden bg-white dark:bg-[hsl(var(--card))]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[12px]">
              <thead>
                <tr className="bg-[#fafafa] dark:bg-white/5 border-b border-black/[0.05]">
                  {["Case", "Priority", "Status", "Customer", "Subject", "Created", "Actions"].map((h) => (
                    <th
                      key={h}
                      className={`px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#86868b] ${
                        h === "Created" || h === "Actions" ? "text-right" : "text-left"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setViewTicket(t)}
                    className="border-b border-black/[0.04] last:border-0 hover:bg-[#f5f5f7] dark:hover:bg-white/5 cursor-pointer"
                  >
                    <td className="px-3 py-2.5">
                      <p className="text-[12px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                        {t.ticketNumber}
                      </p>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex h-5 px-2 rounded-full text-[10px] font-semibold ${priorityChip[t.priority]}`}>
                        {PRIORITY_LABELS[t.priority]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex h-5 px-2 rounded-full text-[10px] font-semibold ${statusChip[t.status]}`}>
                        {STATUS_LABELS[t.status]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="text-[12px] text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{t.customerName}</p>
                      <p className="text-[10px] text-[#86868b]">{t.customerEmail}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="text-[12px] text-[#1d1d1f] truncate max-w-[240px]">{t.subject}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <p className="text-[10px] text-[#86868b] tabular-nums">{formatDate(t.createdAt)}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          className="h-7 w-7 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-[#ff3b30]/10 hover:text-[#ff3b30] cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDelete(t.id)
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4"
          onClick={resetForm}
        >
          <div
            className="w-full max-w-lg rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] overflow-hidden flex flex-col max-h-[90vh] shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.06] shrink-0">
              <div>
                <p className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                  {editingTicket ? "Edit case" : "New after-sale case"}
                </p>
                <p className="text-[12px] text-[#86868b] mt-0.5">Customer details and issue summary</p>
              </div>
              <button
                type="button"
                className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer"
                onClick={resetForm}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-[#86868b]">Customer name *</label>
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  required
                  placeholder="e.g. Danish Attock"
                  className="w-full h-10 rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[13px] text-[#1d1d1f] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[#86868b]">Email *</label>
                  <input
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    required
                    type="email"
                    className="w-full h-10 rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[13px] text-[#1d1d1f] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[12px] font-medium text-[#86868b]">Phone</label>
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="03…"
                    className="w-full h-10 rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[13px] text-[#1d1d1f] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-[#86868b]">Subject *</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                  placeholder="e.g. BMS comm issue"
                  className="w-full h-10 rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[13px] text-[#1d1d1f] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-[#86868b]">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as Ticket["priority"])}
                  className="w-full h-10 rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[13px] text-[#1d1d1f] focus:outline-none"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-[12px] font-medium text-[#86868b]">Description *</label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  rows={4}
                  placeholder="What is the customer reporting?"
                  className="w-full rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 py-2.5 text-[13px] text-[#1d1d1f] placeholder:text-[#86868b] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  className="flex-1 h-10 rounded-full bg-[#f5f5f7] text-[13px] font-semibold text-[#1d1d1f] hover:bg-[#e8e8ed] cursor-pointer"
                  onClick={resetForm}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 h-10 rounded-full bg-[#007aff] text-white text-[13px] font-semibold hover:bg-[#0066d6] disabled:opacity-50 cursor-pointer"
                  disabled={saving}
                >
                  {saving ? "Saving…" : editingTicket ? "Update case" : "Create case"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {viewTicket && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-3 sm:p-4"
          onClick={() => setViewTicket(null)}
        >
          <div
            className="w-full max-w-6xl rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] overflow-hidden flex flex-col max-h-[94vh] shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-black/[0.06] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-full bg-[#007aff]/12 flex items-center justify-center shrink-0">
                  <Ticket className="h-4 w-4 text-[#007aff]" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-[15px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))] truncate">
                      {viewTicket.ticketNumber}
                    </p>
                    <span className={`inline-flex h-5 px-2 rounded-full text-[10px] font-semibold ${priorityChip[viewTicket.priority]}`}>
                      {PRIORITY_LABELS[viewTicket.priority]}
                    </span>
                    <span className={`inline-flex h-5 px-2 rounded-full text-[10px] font-semibold ${statusChip[viewTicket.status]}`}>
                      {STATUS_LABELS[viewTicket.status]}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#86868b] truncate">
                    {viewTicket.customerName} · {viewTicket.subject}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="h-8 px-3 rounded-full bg-[#f5f5f7] text-[12px] font-semibold text-[#1d1d1f] hover:bg-[#e8e8ed] cursor-pointer"
                  onClick={() => openEditForm(viewTicket)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer"
                  onClick={() => setViewTicket(null)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="px-4 sm:px-5 pt-3 pb-2 border-b border-black/[0.06] shrink-0">
              <div className="inline-flex rounded-full bg-[#e8e8ed] dark:bg-white/10 p-0.5">
                {(
                  [
                    ["work", "Diagnosis & close"],
                    ["items", "Battery Item In / Out"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDetailTab(id)}
                    className={`h-8 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer ${
                      detailTab === id
                        ? "bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                        : "text-[#6e6e73] hover:text-[#1d1d1f]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-y-auto p-4 sm:p-5 bg-[#f5f5f7]/60 dark:bg-transparent">
              {detailTab === "items" ? (
                <AfterSaleItemPanel
                  compact
                  actorName={user?.name || user?.email || "After Sale"}
                  tickets={tickets}
                  lockTicketId={viewTicket.id}
                  lockTicketNumber={viewTicket.ticketNumber}
                  lockCustomerName={viewTicket.customerName}
                  lockCustomerPhone={viewTicket.customerPhone}
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
                    <div className="xl:col-span-1 space-y-3">
                      <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] p-4">
                        <p className="text-[11px] font-medium text-[#86868b] mb-1.5">Case overview</p>
                        <p className="text-[15px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                          {viewTicket.subject}
                        </p>
                        <p className="text-[13px] mt-2 whitespace-pre-wrap text-[#1d1d1f]/80 dark:text-[hsl(var(--foreground))]">
                          {viewTicket.description}
                        </p>
                      </div>

                      <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] p-4 space-y-2.5">
                        <p className="text-[11px] font-medium text-[#86868b]">Customer</p>
                        <div className="flex items-center gap-2.5 text-[13px] text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                          <Mail className="h-3.5 w-3.5 text-[#86868b] shrink-0" />
                          <span className="truncate">{viewTicket.customerEmail}</span>
                        </div>
                        {viewTicket.customerPhone && (
                          <div className="flex items-center gap-2.5 text-[13px] text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                            <Phone className="h-3.5 w-3.5 text-[#86868b] shrink-0" />
                            <span>{viewTicket.customerPhone}</span>
                          </div>
                        )}
                        <p className="text-[11px] text-[#86868b] pt-1">
                          Created {formatDate(viewTicket.createdAt)}
                          {viewTicket.closedAt ? ` · Closed ${formatDate(viewTicket.closedAt)}` : ""}
                        </p>
                      </div>
                    </div>

                    <div className="xl:col-span-2 space-y-3">
                      <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] p-4">
                        <p className="text-[11px] font-medium text-[#86868b] mb-2.5">Status</p>
                        <div className="inline-flex flex-wrap rounded-full bg-[#e8e8ed] dark:bg-white/10 p-0.5 gap-0.5">
                          {(["open", "in_progress", "resolved", "closed"] as const).map((status) => (
                            <button
                              key={status}
                              type="button"
                              onClick={() => handleStatusChange(viewTicket, status)}
                              className={`h-8 px-3 rounded-full text-[12px] font-semibold cursor-pointer ${
                                viewTicket.status === status
                                  ? "bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                                  : "text-[#6e6e73] hover:text-[#1d1d1f]"
                              }`}
                            >
                              {STATUS_LABELS[status]}
                            </button>
                          ))}
                        </div>
                      </div>

                      {viewTicket.status !== "open" && (
                        <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] p-4">
                          <p className="text-[11px] font-medium text-[#86868b] mb-2">Resolution notes</p>
                          <textarea
                            value={viewTicket.resolution || ""}
                            onChange={(e) => handleResolutionChange(viewTicket, e.target.value)}
                            rows={3}
                            placeholder="Add resolution notes…"
                            className="w-full rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 py-2.5 text-[13px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                          />
                        </div>
                      )}

                      {workflow && (
                        <div className="rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] p-4 space-y-3">
                          <p className="text-[11px] font-medium text-[#86868b]">Diagnostic checklist</p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                            {DIAGNOSIS_STAGES.map((stage) => {
                              const checked = workflow.diagnosisSteps.includes(stage)
                              return (
                                <label
                                  key={stage}
                                  className={`flex items-start gap-2 text-[12px] rounded-[12px] p-2.5 cursor-pointer ${
                                    checked ? "bg-[#007aff]/8 text-[#1d1d1f]" : "bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#ececef]"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    className="mt-0.5 accent-[#007aff]"
                                    checked={checked}
                                    onChange={(e) => {
                                      const nextSteps = e.target.checked
                                        ? [...workflow.diagnosisSteps, stage]
                                        : workflow.diagnosisSteps.filter((s) => s !== stage)
                                      const next = { ...workflow, diagnosisSteps: nextSteps }
                                      setWorkflow(next)
                                      saveWorkflowDraft(next)
                                    }}
                                  />
                                  <span>{stage}</span>
                                </label>
                              )
                            })}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <p className="text-[12px] font-medium text-[#86868b] mb-1">Findings</p>
                              <textarea
                                value={workflow.supportFindings}
                                onChange={(e) => setWorkflow({ ...workflow, supportFindings: e.target.value })}
                                onBlur={() => saveWorkflowDraft(workflow)}
                                rows={3}
                                placeholder="What was diagnosed?"
                                className="w-full rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 py-2 text-[12px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                              />
                            </div>
                            <div>
                              <p className="text-[12px] font-medium text-[#86868b] mb-1">Fix applied</p>
                              <textarea
                                value={workflow.supportFix}
                                onChange={(e) => setWorkflow({ ...workflow, supportFix: e.target.value })}
                                onBlur={() => saveWorkflowDraft(workflow)}
                                rows={3}
                                placeholder="What fix was applied?"
                                className="w-full rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 py-2 text-[12px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              className={`h-8 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer ${
                                workflow.issueFound
                                  ? "bg-[#34c759] text-white"
                                  : "bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed]"
                              }`}
                              onClick={() => {
                                const next = { ...workflow, issueFound: !workflow.issueFound }
                                setWorkflow(next)
                                saveWorkflowDraft(next)
                              }}
                            >
                              {workflow.issueFound ? "Issue found ✓" : "Mark issue found"}
                            </button>
                            <button
                              type="button"
                              className="h-8 px-3.5 rounded-full bg-[#f5f5f7] text-[12px] font-semibold text-[#1d1d1f] hover:bg-[#e8e8ed] disabled:opacity-40 cursor-pointer"
                              disabled={workflow.diagnosisSteps.length < 5}
                              onClick={async () => {
                                const next = { ...workflow, escalatedToGround: true }
                                await saveWorkflowDraft(next)
                                await updateTicketStatus(viewTicket, "in_progress")
                              }}
                            >
                              Escalate to ground staff
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {workflow && (
                    <div className="mt-3 rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] p-4 space-y-3">
                      {workflow.escalatedToGround && (
                        <div className="rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 p-3 space-y-3">
                          <p className="text-[11px] font-medium text-[#86868b]">Ground staff</p>
                          <textarea
                            value={workflow.groundStaffNotes}
                            onChange={(e) => setWorkflow({ ...workflow, groundStaffNotes: e.target.value })}
                            onBlur={() => saveWorkflowDraft(workflow)}
                            rows={3}
                            placeholder="Ground staff findings / fix…"
                            className="w-full rounded-[12px] bg-white dark:bg-white/5 border-0 px-3 py-2 text-[12px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                          />
                          <button
                            type="button"
                            className={`h-8 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer ${
                              workflow.groundStaffFixed
                                ? "bg-[#34c759] text-white"
                                : "bg-white text-[#1d1d1f] hover:bg-[#e8e8ed]"
                            }`}
                            onClick={() => {
                              const next = { ...workflow, groundStaffFixed: !workflow.groundStaffFixed }
                              setWorkflow(next)
                              saveWorkflowDraft(next)
                            }}
                          >
                            {workflow.groundStaffFixed ? "Marked fixed by ground staff" : "Mark fixed by ground staff"}
                          </button>
                          <textarea
                            value={workflow.supportFinalNotes}
                            onChange={(e) => setWorkflow({ ...workflow, supportFinalNotes: e.target.value })}
                            onBlur={() => saveWorkflowDraft(workflow)}
                            rows={2}
                            placeholder="Support final notes after ground fix…"
                            className="w-full rounded-[12px] bg-white dark:bg-white/5 border-0 px-3 py-2 text-[12px] resize-none focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                          />
                        </div>
                      )}

                      <div className="rounded-[12px] bg-[#f5f5f7] dark:bg-white/5 p-3 space-y-3">
                        <label className="flex items-center gap-2 text-[12px] font-medium text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
                          <input
                            type="checkbox"
                            className="accent-[#007aff]"
                            checked={workflow.warrantyClaimed}
                            onChange={(e) => {
                              const next = { ...workflow, warrantyClaimed: e.target.checked }
                              setWorkflow(next)
                              saveWorkflowDraft(next)
                            }}
                          />
                          Warranty claim (item returned and replacement issued)
                        </label>
                        {workflow.warrantyClaimed && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <input
                              value={workflow.returnedItem}
                              onChange={(e) => setWorkflow({ ...workflow, returnedItem: e.target.value })}
                              onBlur={() => saveWorkflowDraft(workflow)}
                              placeholder="Returned item"
                              className="h-9 rounded-[12px] bg-white dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                            />
                            <input
                              value={workflow.replacementItem}
                              onChange={(e) => setWorkflow({ ...workflow, replacementItem: e.target.value })}
                              onBlur={() => saveWorkflowDraft(workflow)}
                              placeholder="Replacement item"
                              className="h-9 rounded-[12px] bg-white dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                            />
                            <input
                              value={workflow.replacementInvoiceNumber}
                              onChange={(e) =>
                                setWorkflow({ ...workflow, replacementInvoiceNumber: e.target.value })
                              }
                              onBlur={() => saveWorkflowDraft(workflow)}
                              placeholder="New invoice number"
                              className="h-9 rounded-[12px] bg-white dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                            />
                            <input
                              value={workflow.replacementDispatchNoteNumber}
                              onChange={(e) =>
                                setWorkflow({ ...workflow, replacementDispatchNoteNumber: e.target.value })
                              }
                              onBlur={() => saveWorkflowDraft(workflow)}
                              placeholder="New dispatch note number"
                              className="h-9 rounded-[12px] bg-white dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="h-8 px-3.5 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#0066d6] disabled:opacity-40 cursor-pointer"
                          disabled={!workflow.issueFound || !workflow.supportFix || savingWorkflow}
                          onClick={() => closeTicketAndDownloadReport(viewTicket, workflow.supportFix)}
                        >
                          <Download className="h-3.5 w-3.5" /> Close case & download PDF
                        </button>
                        <button
                          type="button"
                          className="h-8 px-3.5 rounded-full bg-[#f5f5f7] text-[12px] font-semibold text-[#1d1d1f] hover:bg-[#e8e8ed] disabled:opacity-40 cursor-pointer"
                          disabled={
                            !(workflow.escalatedToGround && workflow.groundStaffFixed && workflow.supportFinalNotes) ||
                            savingWorkflow
                          }
                          onClick={() => closeTicketAndDownloadReport(viewTicket, workflow.supportFinalNotes)}
                        >
                          Close after ground fix
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
