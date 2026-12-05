"use client"
import { useEffect, useState } from "react"
import { Topbar } from "@/components/layout/topbar"
import { useAuth } from "@/components/auth-provider"
import { TicketsManager } from "@/components/tickets/tickets-manager"
import { AfterSaleItemPanel } from "@/components/tickets/after-sale-item-panel"
import { LeadsManager } from "@/components/crm/leads-manager"

export default function TicketsPage() {
  const { user } = useAuth()
  const [tab, setTab] = useState<"cases" | "items" | "leads">("cases")
  const [ticketOptions, setTicketOptions] = useState<
    Array<{ id: string; ticketNumber: string; customerName: string; customerPhone?: string | null }>
  >([])

  useEffect(() => {
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem("crm-lead-detail-id")) {
      setTab("leads")
    }
  }, [])

  useEffect(() => {
    async function loadTickets() {
      try {
        const res = await fetch("/api/db/tickets")
        const data = await res.json()
        if (!Array.isArray(data)) return
        setTicketOptions(
          data.map((t: Record<string, unknown>) => ({
            id: String(t.id || ""),
            ticketNumber: String(t.ticketNumber || ""),
            customerName: String(t.customerName || ""),
            customerPhone: t.customerPhone ? String(t.customerPhone) : null,
          })),
        )
      } catch {
        // ignore
      }
    }
    void loadTickets()
  }, [tab])

  if (!user) return null

  const tabs: Array<{ id: typeof tab; label: string }> = [
    { id: "cases", label: "Cases" },
    { id: "items", label: "Item In / Out" },
    { id: "leads", label: "Leads" },
  ]

  return (
    <>
      <Topbar title="After Sale" description="Cases, battery in/out, and leads" />
      <div className="flex-1 overflow-auto bg-[#f5f5f7] dark:bg-[hsl(var(--background))]">
        <div className="p-3 sm:p-4 max-w-7xl mx-auto space-y-2.5">
          <div className="inline-flex rounded-full bg-[#e8e8ed] dark:bg-white/10 p-0.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`h-7 px-3 rounded-full text-[11px] font-semibold cursor-pointer transition-all ${
                  tab === t.id
                    ? "bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                    : "text-[#6e6e73] hover:text-[#1d1d1f]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "cases" && <TicketsManager />}
          {tab === "items" && (
            <AfterSaleItemPanel
              actorName={user.name || user.email || "After Sale"}
              tickets={ticketOptions}
            />
          )}
          {tab === "leads" && (
            <LeadsManager
              currentUser={user.name || user.email || "Staff"}
              currentUserId={user.id}
              userRole={user.role}
            />
          )}
        </div>
      </div>
    </>
  )
}
