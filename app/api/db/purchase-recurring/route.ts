import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/db"
import {
  generateMonthlyPurchaseLedgers,
  listPurchaseRecurring,
} from "@/lib/purchase-recurring-server"

function scopeOf(raw: unknown) {
  return String(raw || "P1").trim().toUpperCase() || "P1"
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const purchaseScopeId = scopeOf(searchParams.get("scope"))
  const templates = await listPurchaseRecurring(purchaseScopeId)
  return NextResponse.json({ templates })
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const purchaseScopeId = scopeOf(body.purchaseScopeId)
  const name = String(body.name || "").trim()
  const totalAmount = Math.max(0, Number(body.totalAmount) || 0)
  if (!name) return NextResponse.json({ error: "Name is required" }, { status: 400 })
  if (!(totalAmount > 0)) return NextResponse.json({ error: "Amount is required" }, { status: 400 })

  const linkMode =
    body.linkMode === "project" || body.linkMode === "supplier" ? body.linkMode : "general"
  const dayOfMonth = Math.min(28, Math.max(1, Number(body.dayOfMonth) || 1))

  const template = await prisma.erpPurchaseRecurring.create({
    data: {
      purchaseScopeId,
      name,
      linkMode,
      projectName: String(body.projectName || "").trim(),
      supplierId: body.supplierId ? String(body.supplierId) : null,
      supplierName: String(body.supplierName || "").trim(),
      productName: String(body.productName || name).trim(),
      transactionType: String(body.transactionType || "expense"),
      category: String(body.category || "expense"),
      totalAmount,
      dayOfMonth,
      notes: String(body.notes || "").trim(),
      createdBy: String(body.createdBy || ""),
      active: true,
    },
  })

  const generated = await generateMonthlyPurchaseLedgers(
    purchaseScopeId,
    String(body.createdBy || "system"),
  )
  return NextResponse.json({ template, generated })
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const id = String(body.id || "").trim()
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 })
  const template = await prisma.erpPurchaseRecurring.update({
    where: { id },
    data: { active: Boolean(body.active) },
  })
  return NextResponse.json({ template })
}

export async function DELETE(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const id = String(body.id || "").trim()
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 })
  await prisma.erpPurchaseRecurring.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
