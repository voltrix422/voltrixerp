import type { Order } from "@/lib/orders"
import { getOrderAmountPaid, getOrderCreditBalance } from "@/lib/orders"
import {
  getPosOrderCompanyAmount,
  getPosOrderProfit,
  getPosOrderSellAmount,
} from "@/lib/branch-pos-profit"
import type { PosAdminOrderBrief } from "@/lib/pos-admin"
import { dateRangeLabel, downloadPlainReportPdf, pkr, type PlainTable } from "@/lib/plain-report-pdf"

export type PosOrderExportRow = {
  orderNumber: string
  createdAt: string
  branchName: string
  clientName: string
  status: string
  items: string
  sale: number
  company: number
  received: number
  credit: number
  profit: number
  createdBy: string
}

function prettyStatus(value: string) {
  return String(value || "—")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function shortWhen(iso: string) {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso || "—"
  return parsed.toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })
}

function itemsLine(order: Pick<Order, "items">) {
  return (order.items || [])
    .map((i) => {
      const qty = Number(i.qty) || 0
      const name = String(i.description || i.model || "Item").trim() || "Item"
      return qty ? `${qty}× ${name}` : name
    })
    .filter(Boolean)
    .join("; ")
}

export function orderToPosExportRow(order: Order, branchName = ""): PosOrderExportRow {
  return {
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    branchName,
    clientName: order.clientName || "—",
    status: prettyStatus(order.status),
    items: itemsLine(order),
    sale: getPosOrderSellAmount(order) || Number(order.total) || 0,
    company: getPosOrderCompanyAmount(order),
    received: getOrderAmountPaid(order),
    credit: getOrderCreditBalance(order),
    profit: getPosOrderProfit(order),
    createdBy: order.createdBy || "",
  }
}

export function adminBriefToPosExportRow(row: PosAdminOrderBrief): PosOrderExportRow {
  return {
    orderNumber: row.orderNumber,
    createdAt: row.createdAt,
    branchName: row.branchName || "",
    clientName: row.clientName || "—",
    status: prettyStatus(row.status),
    items: row.itemCount ? `${row.itemCount} item${row.itemCount === 1 ? "" : "s"}` : "",
    sale: Number(row.sellAmount) || Number(row.total) || 0,
    company: Number(row.companyAmount) || 0,
    received: Number(row.receivedAmount) || 0,
    credit: Number(row.creditAmount) || 0,
    profit: Number(row.profit) || 0,
    createdBy: row.createdBy || "",
  }
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pos"
}

function periodLabel(from: string, to: string, allTime: boolean) {
  if (allTime) return "All time"
  return dateRangeLabel(from, to)
}

function fileStamp(from: string, to: string, allTime: boolean) {
  if (allTime) return "all-time"
  if (from && to) return `${from}-to-${to}`
  if (from) return `from-${from}`
  if (to) return `to-${to}`
  return new Date().toISOString().slice(0, 10)
}

function totals(rows: PosOrderExportRow[]) {
  return rows.reduce(
    (acc, row) => ({
      sale: acc.sale + row.sale,
      company: acc.company + row.company,
      received: acc.received + row.received,
      credit: acc.credit + row.credit,
      profit: acc.profit + row.profit,
    }),
    { sale: 0, company: 0, received: 0, credit: 0, profit: 0 },
  )
}

export async function downloadPosOrdersPdf(opts: {
  rows: PosOrderExportRow[]
  scopeLabel: string
  from?: string
  to?: string
  allTime?: boolean
  exportedBy?: string
}) {
  const allTime = Boolean(opts.allTime)
  const from = opts.from || ""
  const to = opts.to || ""
  const range = periodLabel(from, to, allTime)
  const withBranch = opts.rows.some((r) => Boolean(r.branchName))
  const sum = totals(opts.rows)

  const columns = withBranch
    ? [
        { header: "Order", width: 18 },
        { header: "Date", width: 22 },
        { header: "Branch", width: 20, small: true },
        { header: "Client", width: 26 },
        { header: "Status", width: 16 },
        { header: "Sale", align: "right" as const, width: 18 },
        { header: "Received", align: "right" as const, width: 18 },
        { header: "Credit", align: "right" as const, width: 16 },
        { header: "Profit", align: "right" as const, width: 16 },
      ]
    : [
        { header: "Order", width: 20 },
        { header: "Date", width: 24 },
        { header: "Client", width: 32 },
        { header: "Status", width: 18 },
        { header: "Sale", align: "right" as const, width: 20 },
        { header: "Received", align: "right" as const, width: 20 },
        { header: "Credit", align: "right" as const, width: 18 },
        { header: "Profit", align: "right" as const, width: 18 },
      ]

  const dataRows = opts.rows.map((row) => {
    const cells: (string | number)[] = [row.orderNumber, shortWhen(row.createdAt)]
    if (withBranch) cells.push(row.branchName || "—")
    cells.push(
      row.clientName || "—",
      row.status,
      pkr(row.sale),
      pkr(row.received),
      pkr(row.credit),
      pkr(row.profit),
    )
    return cells
  })

  const foot = withBranch
    ? ["", "", "", String(opts.rows.length), "", pkr(sum.sale), pkr(sum.received), pkr(sum.credit), pkr(sum.profit)]
    : ["", "", String(opts.rows.length), "", pkr(sum.sale), pkr(sum.received), pkr(sum.credit), pkr(sum.profit)]

  const tables: PlainTable[] = [
    {
      title: "Summary",
      columns: [
        { header: "Metric", width: 70 },
        { header: "Value", align: "right", width: 50 },
      ],
      rows: [
        ["Orders", String(opts.rows.length)],
        ["Sales", pkr(sum.sale)],
        ["Company amount", pkr(sum.company)],
        ["Received", pkr(sum.received)],
        ["Credit / owed", pkr(sum.credit)],
        ["Profit", pkr(sum.profit)],
      ],
    },
    {
      title: `Orders · ${opts.scopeLabel}`,
      columns,
      rows: dataRows.length
        ? dataRows
        : [withBranch ? ["No orders", "", "", "", "", "", "", "", ""] : ["No orders", "", "", "", "", "", "", ""]],
      foot: dataRows.length ? foot : undefined,
    },
  ]

  const generated = new Date().toLocaleString("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })

  await downloadPlainReportPdf({
    title: `POS orders · ${opts.scopeLabel}`,
    subtitle: range,
    meta: [
      `${opts.exportedBy ? `${opts.exportedBy} · ` : ""}Generated ${generated} (Pakistan time)`,
      `Sales ${pkr(sum.sale)} · Received ${pkr(sum.received)} · Credit ${pkr(sum.credit)} · Profit ${pkr(sum.profit)}`,
    ],
    filename: `pos-orders-${slug(opts.scopeLabel)}-${fileStamp(from, to, allTime)}.pdf`,
    compact: true,
    landscape: true,
    tables,
  })
}

export async function downloadPosOrdersExcel(opts: {
  rows: PosOrderExportRow[]
  scopeLabel: string
  from?: string
  to?: string
  allTime?: boolean
}) {
  const ExcelJSMod = await import("exceljs")
  const ExcelJS = ExcelJSMod.default
  const wb = new ExcelJS.Workbook()
  wb.creator = "Voltrix ERP"
  wb.created = new Date()

  const sheet = wb.addWorksheet("POS orders", { views: [{ state: "frozen", ySplit: 1 }] })
  const withBranch = opts.rows.some((r) => Boolean(r.branchName))
  sheet.columns = [
    { header: "Order", key: "orderNumber", width: 16 },
    { header: "Date", key: "date", width: 22 },
    ...(withBranch ? [{ header: "Branch", key: "branchName", width: 22 }] : []),
    { header: "Client", key: "clientName", width: 28 },
    { header: "Status", key: "status", width: 14 },
    { header: "Items", key: "items", width: 40 },
    { header: "Sale (PKR)", key: "sale", width: 14 },
    { header: "Company (PKR)", key: "company", width: 16 },
    { header: "Received (PKR)", key: "received", width: 16 },
    { header: "Credit (PKR)", key: "credit", width: 14 },
    { header: "Profit (PKR)", key: "profit", width: 14 },
    { header: "Created by", key: "createdBy", width: 18 },
  ]

  const header = sheet.getRow(1)
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1FACA6" } }
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 }
    cell.alignment = { vertical: "middle", wrapText: true }
  })
  header.height = 20

  for (const row of opts.rows) {
    const added = sheet.addRow({
      orderNumber: row.orderNumber,
      date: shortWhen(row.createdAt),
      branchName: row.branchName,
      clientName: row.clientName,
      status: row.status,
      items: row.items,
      sale: row.sale,
      company: row.company,
      received: row.received,
      credit: row.credit,
      profit: row.profit,
      createdBy: row.createdBy,
    })
    for (const key of ["sale", "company", "received", "credit", "profit"] as const) {
      added.getCell(key).numFmt = "#,##0.00"
    }
    added.alignment = { vertical: "middle", wrapText: true }
  }

  const sum = totals(opts.rows)
  sheet.addRow({})
  const totalRow = sheet.addRow({
    orderNumber: opts.allTime ? "All time totals" : "Range totals",
    clientName: `${opts.rows.length} orders · ${opts.scopeLabel}`,
    sale: sum.sale,
    company: sum.company,
    received: sum.received,
    credit: sum.credit,
    profit: sum.profit,
  })
  totalRow.font = { bold: true }
  for (const key of ["sale", "company", "received", "credit", "profit"] as const) {
    totalRow.getCell(key).numFmt = "#,##0.00"
  }

  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob)
  a.download = `pos-orders-${slug(opts.scopeLabel)}-${fileStamp(opts.from || "", opts.to || "", Boolean(opts.allTime))}.xlsx`
  a.click()
  URL.revokeObjectURL(a.href)
}
