export type PurchaseRecurringTemplate = {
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
  createdAt: string
  updatedAt: string
}

export async function getPurchaseRecurringTemplates(purchaseScopeId: string) {
  const res = await fetch(`/api/db/purchase-recurring?scope=${encodeURIComponent(purchaseScopeId)}`)
  if (!res.ok) throw new Error("Failed to load monthly purchases")
  const data = await res.json()
  return (data.templates ?? []) as PurchaseRecurringTemplate[]
}

export async function savePurchaseRecurringTemplate(
  purchaseScopeId: string,
  body: {
    name: string
    totalAmount: number
    productName?: string
    linkMode?: string
    projectName?: string
    supplierId?: string | null
    supplierName?: string
    dayOfMonth?: number
    notes?: string
    createdBy?: string
  },
) {
  const res = await fetch("/api/db/purchase-recurring", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ purchaseScopeId, ...body }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || "Failed to save monthly purchase")
  }
  return res.json() as Promise<{ template: PurchaseRecurringTemplate; generated: { period: string; created: number } }>
}

export async function setPurchaseRecurringActive(id: string, active: boolean) {
  const res = await fetch("/api/db/purchase-recurring", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, active }),
  })
  if (!res.ok) throw new Error("Failed to update monthly purchase")
}

export async function deletePurchaseRecurringTemplate(id: string) {
  const res = await fetch("/api/db/purchase-recurring", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  })
  if (!res.ok) throw new Error("Failed to delete monthly purchase")
}
