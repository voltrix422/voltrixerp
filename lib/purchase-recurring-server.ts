import { prisma } from "@/lib/db"
import type { PurchaseRecurringTemplate } from "@/lib/purchase-recurring"

function karachiNow() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Karachi" }))
}

export function currentKarachiPeriod(now = karachiNow()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  return `${y}-${m}`
}

export function dateForPeriod(period: string, dayOfMonth: number) {
  const [y, month] = period.split("-").map(Number)
  if (!y || !month) return `${period}-01`
  const last = new Date(y, month, 0).getDate()
  const day = Math.min(Math.max(1, dayOfMonth || 1), Math.min(last, 28))
  return `${period}-${String(day).padStart(2, "0")}`
}

async function nextLedgerNumbers(purchaseScopeId: string, count: number): Promise<string[]> {
  const rows = await prisma.erpPurchaseLedger.findMany({
    where: { purchaseScopeId },
    select: { ledgerNumber: true },
  })
  let max = 0
  for (const row of rows) {
    const match = row.ledgerNumber.match(/PL-(\d+)/i)
    if (match) max = Math.max(max, parseInt(match[1], 10))
  }
  return Array.from({ length: count }, (_, i) => `PL-${String(max + 1 + i).padStart(4, "0")}`)
}

function mapTemplate(row: {
  id: string
  purchaseScopeId: string
  name: string
  linkMode: string
  projectName: string
  supplierId: string | null
  supplierName: string
  productName: string
  transactionType: string
  category: string
  totalAmount: number
  dayOfMonth: number
  notes: string
  active: boolean
  createdBy: string
  createdAt: Date
  updatedAt: Date
}): PurchaseRecurringTemplate {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function listPurchaseRecurring(purchaseScopeId: string) {
  const rows = await prisma.erpPurchaseRecurring.findMany({
    where: { purchaseScopeId },
    orderBy: { createdAt: "desc" },
  })
  return rows.map(mapTemplate)
}

export async function generateMonthlyPurchaseLedgers(purchaseScopeId: string, createdBy = "system") {
  const period = currentKarachiPeriod()
  const templates = await prisma.erpPurchaseRecurring.findMany({
    where: { purchaseScopeId, active: true },
  })
  if (templates.length === 0) return { period, created: 0 }

  const existing = await prisma.erpPurchaseLedger.findMany({
    where: {
      purchaseScopeId,
      recurringId: { in: templates.map(t => t.id) },
      recurringPeriod: period,
    },
    select: { recurringId: true },
  })
  const already = new Set(existing.map(r => r.recurringId).filter(Boolean) as string[])
  const pending = templates.filter(t => !already.has(t.id))
  if (pending.length === 0) return { period, created: 0 }

  const numbers = await nextLedgerNumbers(purchaseScopeId, pending.length)
  let created = 0
  for (let i = 0; i < pending.length; i++) {
    const t = pending[i]
    const amount = Math.max(0, Number(t.totalAmount) || 0)
    if (!(amount > 0)) continue
    const itemName = (t.productName || t.name).trim() || t.name
    const date = dateForPeriod(period, t.dayOfMonth)
    const linkMode = t.linkMode === "project" || t.linkMode === "supplier" ? t.linkMode : "general"
    const item = {
      id: `recurring-${t.id}-${period}`,
      productName: itemName,
      quantity: 1,
      unitPrice: amount,
      lineTotal: amount,
    }
    const supplierName = t.supplierName.trim()
    const supplierGroups =
      supplierName || t.supplierId
        ? [
            {
              id: `recurring-g-${t.id}-${period}`,
              supplierId: t.supplierId,
              supplierName: supplierName || t.name,
              accountDetails: "",
              items: [item],
              amountPaid: 0,
              amountDue: amount,
              discount: 0,
              date,
            },
          ]
        : []
    try {
      await prisma.erpPurchaseLedger.create({
        data: {
          purchaseScopeId,
          ledgerNumber: numbers[i],
          transactionDate: date,
          linkMode,
          projectName: t.projectName || (linkMode === "project" ? t.name : ""),
          supplierId: t.supplierId,
          supplierName: supplierName,
          productName: itemName,
          transactionType: t.transactionType || "expense",
          category: t.category || "expense",
          quantity: 1,
          unitPrice: amount,
          totalAmount: amount,
          amountPaid: 0,
          amountDue: amount,
          items: [item],
          supplierGroups,
          payments: [],
          notes: t.notes || "Monthly recurring purchase",
          dueDate: date,
          createdBy,
          recurringId: t.id,
          recurringPeriod: period,
        },
      })
      created += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (!/unique|duplicate/i.test(message)) throw err
    }
  }
  return { period, created }
}
