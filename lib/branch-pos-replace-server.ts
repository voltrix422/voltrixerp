import { prisma } from "@/lib/db"
import type { Prisma } from "@prisma/client"
import { resolveBranchRows } from "@/lib/branch-pos-order-stock-server"
import type { OrderFulfillmentSerialAllocation } from "@/lib/order-fulfillment-serials"
import type { OrderReplacementDisposition, OrderReplacementLine } from "@/lib/orders"
import { resolveOrderItemModel } from "@/lib/orders"
import { parseProductQrPayload } from "@/lib/parse-product-qr"
import { addYears } from "@/lib/warranty-activation"
import { warrantyYearsForProduct } from "@/lib/warranty-policy"

export type ReplaceBranchPosItemInput = {
  orderId: string
  orderItemId: string
  oldSerialNumber?: string
  newSerialNumber?: string
  disposition: OrderReplacementDisposition
  reason: string
  photoUrls?: string[]
  replacedBy: string
}

function extractSerial(raw: string) {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  try {
    const parsed = parseProductQrPayload(trimmed)
    if (parsed.serialNumber?.trim()) return parsed.serialNumber.trim()
  } catch {
    // plain serial
  }
  return trimmed.split(/[\s,;]+/)[0]?.trim() ?? trimmed
}

async function ensureReplacementWarranty(params: {
  serialNumber: string
  model: string
  productName: string
  orderNumber: string
  clientName: string
  warrantyHolderName?: string
  createdBy: string
}) {
  const sn = params.serialNumber.trim()
  if (!sn) return
  const soldDate = new Date()
  const placeholderEnd = addYears(
    soldDate,
    warrantyYearsForProduct(params.model || params.productName, sn),
  )
  const note = `Branch POS replacement on ${params.orderNumber}. Scan QR to start warranty.`
  const holderName = (params.warrantyHolderName || "").trim() || null
  const existing = await prisma.erpWarranty.findFirst({
    where: { serialNumber: { equals: sn, mode: "insensitive" } },
  })
  if (existing) {
    await prisma.erpWarranty.update({
      where: { id: existing.id },
      data: {
        customerName: holderName,
        soldDate,
        warrantyStartDate: soldDate,
        warrantyEndDate: placeholderEnd,
        activatedAt: null,
        notes: note,
        productName: params.model || params.productName || existing.productName,
        serialNumber: sn,
      },
    })
    return
  }
  await prisma.erpWarranty.create({
    data: {
      serialNumber: sn,
      productName: params.model || params.productName || sn,
      soldDate,
      warrantyStartDate: soldDate,
      warrantyEndDate: placeholderEnd,
      activatedAt: null,
      customerName: holderName,
      notes: note,
      createdBy: params.createdBy || "Branch POS",
    },
  })
}

/** Take 1 sellable unit from this branch for the replacement going to the customer. */
async function deductOneFromBranch(
  tx: Prisma.TransactionClient,
  branchId: string,
  item: {
    id?: string
    description?: string
    unit?: string
    inventoryItemId?: string
    branchInventoryId?: string
    branchInventoryIds?: string[]
    model?: string
  },
) {
  const rows = await resolveBranchRows(tx, branchId, item)
  const withStock = rows.filter((r) => r.quantity > 0)
  if (withStock.length === 0) {
    throw new Error(`No branch stock for replacement (${item.description || item.model || "item"})`)
  }
  const target = withStock[0]
  await tx.erpBranchInventory.update({
    where: { id: target.id },
    data: { quantity: target.quantity - 1 },
  })
  return target
}

/** Put the returned unit on the same product row: sellable or faulty. */
async function restoreOldToBranch(
  tx: Prisma.TransactionClient,
  branchId: string,
  item: {
    id?: string
    description?: string
    unit?: string
    inventoryItemId?: string
    branchInventoryId?: string
    branchInventoryIds?: string[]
    model?: string
  },
  disposition: OrderReplacementDisposition,
) {
  const rows = await resolveBranchRows(tx, branchId, item)
  if (rows.length === 0) {
    throw new Error("Could not find branch stock row for the returned unit")
  }
  const target = rows[0]
  if (disposition === "faulty") {
    await tx.erpBranchInventory.update({
      where: { id: target.id },
      data: { faultyQty: (Number(target.faultyQty) || 0) + 1 },
    })
  } else {
    await tx.erpBranchInventory.update({
      where: { id: target.id },
      data: { quantity: target.quantity + 1 },
    })
  }
  return target
}

export async function replaceBranchPosOrderItemServer(input: ReplaceBranchPosItemInput) {
  const order = await prisma.erpOrder.findUnique({ where: { id: input.orderId } })
  if (!order) throw new Error("Order not found")
  if (String(order.source || "").trim().toLowerCase() !== "branch_pos") {
    throw new Error("This replacement is only for Branch POS orders")
  }
  if (order.status !== "delivered") throw new Error("Only delivered orders can be replaced")
  if (!order.inventoryDeductedAt) throw new Error("Stock has not been deducted for this order yet")
  const branchId = String(order.branchId || "").trim()
  if (!branchId) throw new Error("Order has no branch")

  const items = Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : []
  const orderItem = items.find((item) => String(item.id || "") === input.orderItemId)
  if (!orderItem) throw new Error("Order line not found")
  if (Boolean(orderItem.isCustom)) throw new Error("Custom lines cannot be replaced")

  const allocations = Array.isArray(order.fulfillmentSerialAllocations)
    ? (order.fulfillmentSerialAllocations as unknown as OrderFulfillmentSerialAllocation[])
    : []
  const lineAllocations = allocations.filter((a) => a.orderItemId === input.orderItemId)
  const oldSn = extractSerial(input.oldSerialNumber || "")
  const newSn = extractSerial(input.newSerialNumber || "")
  const model = resolveOrderItemModel(orderItem as never) || lineAllocations[0]?.model?.trim() || ""
  const reason = input.reason?.trim() || "Item replacement"
  const photoUrls = (input.photoUrls || []).map((u) => u.trim()).filter(Boolean)
  const existingReplacements = Array.isArray(order.replacementLines)
    ? (order.replacementLines as unknown as OrderReplacementLine[])
    : []

  if (lineAllocations.length > 0) {
    if (!oldSn) throw new Error("Select the serial being returned")
    if (!newSn) throw new Error("Scan the new unit from this branch")
    const oldAlloc = lineAllocations.find(
      (a) => a.serialNumber.trim().toLowerCase() === oldSn.toLowerCase(),
    )
    if (!oldAlloc) throw new Error("That serial is not on this order")
    if (lineAllocations.some((a) => a.serialNumber.trim().toLowerCase() === newSn.toLowerCase())) {
      throw new Error("New serial is already on this order")
    }
  }

  const lineForStock = {
    id: String(orderItem.id || ""),
    description: String(orderItem.description || ""),
    unit: String(orderItem.unit || "pcs"),
    model: typeof orderItem.model === "string" ? orderItem.model : undefined,
    inventoryItemId: typeof orderItem.inventoryItemId === "string" ? orderItem.inventoryItemId : undefined,
    branchInventoryId:
      typeof orderItem.branchInventoryId === "string" ? orderItem.branchInventoryId : undefined,
    branchInventoryIds: Array.isArray(orderItem.branchInventoryIds)
      ? (orderItem.branchInventoryIds as string[])
      : undefined,
  }

  const branch = await prisma.erpBranch.findUnique({ where: { id: branchId } })
  const branchName = branch?.name || "Branch"
  const createdBy = input.replacedBy.trim() || "Branch POS"
  const destLabel = input.disposition === "faulty" ? "Faulty" : "In stock"

  const updated = await prisma.$transaction(async (tx) => {
    const deducted = await deductOneFromBranch(tx, branchId, lineForStock)
    const restored = await restoreOldToBranch(tx, branchId, lineForStock, input.disposition)

    let newUnitId: string | undefined
    if (newSn) {
      const existingNew = await tx.erpInventorySerialUnit.findFirst({
        where: { serialNumber: { equals: newSn, mode: "insensitive" } },
      })
      const status = String(existingNew?.status || "").toLowerCase()
      if (existingNew && status !== "in_stock" && status !== "at_branch") {
        throw new Error(`Serial ${newSn} cannot be given (status: ${existingNew.status})`)
      }
      const note = `order:${order.id} ${order.orderNumber} → ${order.clientName} (branch POS replacement)`
      if (existingNew) {
        await tx.erpInventorySerialUnit.update({
          where: { id: existingNew.id },
          data: { status: "delivered", notes: note, specs: order.orderNumber },
        })
        newUnitId = existingNew.id
      } else {
        const created = await tx.erpInventorySerialUnit.create({
          data: {
            serialNumber: newSn,
            productName: String(orderItem.description || ""),
            model: model || "",
            specs: order.orderNumber,
            status: "delivered",
            notes: note,
            scannedBy: createdBy,
          },
        })
        newUnitId = created.id
      }
    }

    if (oldSn) {
      const existingOld = await tx.erpInventorySerialUnit.findFirst({
        where: { serialNumber: { equals: oldSn, mode: "insensitive" } },
      })
      const oldNote = `Returned from ${order.orderNumber}: ${reason} → ${destLabel} at ${branchName}`
      if (existingOld) {
        await tx.erpInventorySerialUnit.update({
          where: { id: existingOld.id },
          data: {
            status: input.disposition === "faulty" ? "faulty" : "at_branch",
            notes: existingOld.notes?.trim()
              ? `${existingOld.notes.trim()}\n${oldNote}`
              : oldNote,
          },
        })
      } else {
        await tx.erpInventorySerialUnit.create({
          data: {
            serialNumber: oldSn,
            productName: String(orderItem.description || ""),
            model: model || "",
            status: input.disposition === "faulty" ? "faulty" : "at_branch",
            notes: oldNote,
            scannedBy: createdBy,
          },
        })
      }
    }

    const nextAllocations = (() => {
      if (!newSn && !oldSn) return allocations
      const withoutOld = oldSn
        ? allocations.filter(
            (a) =>
              !(
                a.orderItemId === input.orderItemId &&
                a.serialNumber.trim().toLowerCase() === oldSn.toLowerCase()
              ),
          )
        : allocations
      if (!newSn) return withoutOld
      return withoutOld.concat([
        {
          orderItemId: input.orderItemId,
          model: model || String(orderItem.description || ""),
          serialNumber: newSn,
          unitId: newUnitId,
        },
      ])
    })()

    const replacement: OrderReplacementLine = {
      id: `repl-${Date.now()}`,
      orderItemId: input.orderItemId,
      oldSerialNumber: oldSn || undefined,
      newSerialNumber: newSn || undefined,
      qty: 1,
      disposition: input.disposition,
      reason,
      photoUrls,
      replacedAt: new Date().toISOString(),
      replacedBy: createdBy,
      description: String(orderItem.description || ""),
      model,
      unit: String(orderItem.unit || "pcs"),
      stockApprovalStatus: "approved",
      stockApprovedAt: new Date().toISOString(),
      stockApprovedBy: createdBy,
      stockApprovalNote: `Applied immediately at ${branchName}`,
    }

    await tx.erpInventoryHistory.create({
      data: {
        itemDescription: deducted.productDescription || String(orderItem.description || "Item"),
        transactionType: "out",
        quantity: 1,
        unit: String(orderItem.unit || deducted.unit || "pcs"),
        referenceType: "branch_pos_order",
        referenceId: order.id,
        referenceNumber: order.orderNumber,
        notes: `Branch POS replace · new unit to customer${newSn ? ` · ${newSn}` : ""} · ${branchName}`,
        locationLabel: branchName,
        createdBy,
      },
    })
    await tx.erpInventoryHistory.create({
      data: {
        itemDescription: restored.productDescription || String(orderItem.description || "Item"),
        transactionType: "in",
        quantity: 1,
        unit: String(orderItem.unit || restored.unit || "pcs"),
        referenceType: input.disposition === "faulty" ? "branch_pos_return" : "branch_pos_restore",
        referenceId: order.id,
        referenceNumber: order.orderNumber,
        notes: `Branch POS replace · old unit → ${destLabel}${oldSn ? ` · ${oldSn}` : ""} · ${reason} · ${branchName}`,
        locationLabel: branchName,
        createdBy,
      },
    })

    return tx.erpOrder.update({
      where: { id: order.id },
      data: {
        fulfillmentSerialAllocations: nextAllocations as unknown as Prisma.InputJsonValue,
        replacementLines: [...existingReplacements, replacement] as unknown as Prisma.InputJsonValue,
      },
    })
  })

  if (newSn) {
    await ensureReplacementWarranty({
      serialNumber: newSn,
      model,
      productName: String(orderItem.description || ""),
      orderNumber: order.orderNumber,
      clientName: order.clientName,
      warrantyHolderName: order.warrantyHolderName,
      createdBy,
    })
  }

  return updated
}
