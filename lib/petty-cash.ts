export interface PettyCashAllocation {
  id: string
  /** Display ref e.g. PC-00001 */
  referenceNumber?: string
  employeeId: string
  employeeName: string
  employeeRole: string
  amount: number
  purpose: string
  payoutMethod?: "cash" | "bank_transfer"
  paymentProof?: string
  paymentProofName?: string
  notes: string
  status: 'pending' | 'active' | 'settled' | 'cancelled' | 'rejected'
  allocatedBy: string
  allocatedAt: string
  settledAt?: string
  reviewedBy?: string
  reviewedAt?: string
  reviewNotes?: string
  statusResetCount?: number
  settlements?: PettyCashSettlement[]
}

export interface PettyCashSettlement {
  id: string
  allocationId: string
  amount: number
  description: string
  proofUrl?: string
  proofName?: string
  submittedBy: string
  submittedAt: string
}

/** Office expense categories for petty cash receipts. */
export const PETTY_CASH_EXPENSE_CATEGORIES = [
  "Food & Meals",
  "Transport",
  "Office Supplies",
  "Stationery",
  "Utilities",
  "Communication",
  "Maintenance & Repairs",
  "Entertainment",
  "Cleaning",
  "Miscellaneous",
  "Other",
] as const

export type PettyCashExpenseCategory = (typeof PETTY_CASH_EXPENSE_CATEGORIES)[number]

export interface PettyCashReceipt {
  id: string
  allocationId: string
  employeeName: string
  description: string
  category: string
  amount: number
  receiptProof?: string
  receiptProofName?: string
  notes: string
  status: 'pending' | 'approved' | 'rejected'
  submittedAt: string
  reviewedBy?: string
  reviewedAt?: string
  reviewNotes?: string
  statusResetCount?: number
  /** Set on list API when proof exists but blob is omitted for performance */
  hasReceiptProof?: boolean
}

export async function getPettyCashAllocations(): Promise<PettyCashAllocation[]> {
  const res = await fetch('/api/db/petty-cash-allocations')
  if (!res.ok) throw new Error('Failed to fetch petty cash allocations')
  return res.json()
}

export async function createPettyCashAllocation(data: {
  employeeId: string
  employeeName: string
  employeeRole: string
  amount: number
  purpose: string
  paymentProof?: string
  paymentProofName?: string
  notes?: string
  allocatedBy: string
  status?: 'pending' | 'active'
}): Promise<PettyCashAllocation> {
  const res = await fetch('/api/db/petty-cash-allocations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
  if (!res.ok) throw new Error('Failed to create petty cash allocation')
  return res.json()
}

export async function createPettyCashRequest(data: {
  employeeId: string
  employeeName: string
  employeeRole: string
  amount: number
  purpose: string
  notes?: string
}): Promise<PettyCashAllocation> {
  return createPettyCashAllocation({
    ...data,
    allocatedBy: data.employeeName,
    status: 'pending',
  })
}

export async function approvePettyCashAllocation(data: {
  id: string
  amount: number
  payoutMethod?: "cash" | "bank_transfer"
  paymentProof?: string | null
  paymentProofName?: string | null
  notes?: string
  reviewedBy: string
}): Promise<PettyCashAllocation> {
  const res = await fetch('/api/db/petty-cash-allocations', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...data,
      status: 'active',
      reviewedAt: new Date().toISOString(),
    }),
  })
  if (!res.ok) throw new Error('Failed to approve petty cash request')
  return res.json()
}

export async function rejectPettyCashAllocation(
  id: string,
  reviewedBy: string,
  reviewNotes?: string
): Promise<PettyCashAllocation> {
  const res = await fetch('/api/db/petty-cash-allocations', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id,
      status: 'rejected',
      reviewedBy,
      reviewNotes,
      reviewedAt: new Date().toISOString(),
    }),
  })
  if (!res.ok) throw new Error('Failed to reject petty cash request')
  return res.json()
}

export async function updatePettyCashAllocationStatus(
  id: string, 
  status: 'pending' | 'active' | 'settled' | 'cancelled' | 'rejected',
  settledAt?: string
): Promise<PettyCashAllocation> {
  const res = await fetch('/api/db/petty-cash-allocations', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, status, settledAt })
  })
  if (!res.ok) throw new Error('Failed to update petty cash allocation')
  return res.json()
}

export async function topUpPettyCashAllocation(data: {
  id: string
  topUpAmount: number
  topUpBy: string
  note?: string
  paymentProof?: string
  paymentProofName?: string
}): Promise<PettyCashAllocation> {
  const res = await fetch('/api/db/petty-cash-allocations', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: data.id,
      topUpAmount: data.topUpAmount,
      topUpBy: data.topUpBy,
      topUpNote: data.note || '',
      topUpProof: data.paymentProof,
      topUpProofName: data.paymentProofName,
    }),
  })
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}))
    throw new Error(payload?.error || 'Failed to add cash to petty cash ledger')
  }
  return res.json()
}

export async function deletePettyCashAllocation(id: string): Promise<void> {
  const res = await fetch(`/api/db/petty-cash-allocations?id=${id}`, {
    method: "DELETE",
  })
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}))
    throw new Error(payload?.error || "Failed to delete petty cash allocation")
  }
}

/** Manually merge other active allocations into a target allocation (same person). */
export async function mergePettyCashAllocations(data: {
  targetId: string
  sourceIds: string[]
  mergedBy: string
}): Promise<PettyCashAllocation> {
  const res = await fetch("/api/db/petty-cash-allocations", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "merge",
      targetId: data.targetId,
      sourceIds: data.sourceIds,
      mergedBy: data.mergedBy,
    }),
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(
      typeof payload?.error === "string" ? payload.error : "Failed to merge petty cash allocations",
    )
  }
  return payload
}

export async function getPettyCashReceipts(allocationId?: string): Promise<PettyCashReceipt[]> {
  const url = allocationId 
    ? `/api/db/petty-cash-receipts?allocationId=${allocationId}`
    : '/api/db/petty-cash-receipts'
  const res = await fetch(url)
  if (!res.ok) throw new Error('Failed to fetch petty cash receipts')
  return res.json()
}

export async function getPettyCashReceiptById(id: string): Promise<PettyCashReceipt> {
  const res = await fetch(`/api/db/petty-cash-receipts?id=${encodeURIComponent(id)}`)
  if (!res.ok) throw new Error('Failed to fetch receipt proof')
  return res.json()
}

export async function createPettyCashReceipt(data: {
  allocationId?: string
  employeeId?: string
  employeeName: string
  employeeRole?: string
  description: string
  category: string
  amount: number
  receiptProof?: string
  receiptProofName?: string
  notes?: string
  /** Deprecated: receipts now always require admin approval. */
  selfSubmit?: boolean
  submittedBy?: string
}): Promise<PettyCashReceipt> {
  const res = await fetch('/api/db/petty-cash-receipts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
  if (!res.ok) throw new Error('Failed to create petty cash receipt')
  return res.json()
}

export async function updatePettyCashReceiptStatus(
  id: string,
  status: 'pending' | 'approved' | 'rejected',
  reviewedBy: string,
  reviewedById: string,
  reviewNotes?: string
): Promise<PettyCashReceipt> {
  const res = await fetch('/api/db/petty-cash-receipts', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, status, reviewedBy, reviewedById, reviewNotes })
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(
      typeof payload?.error === 'string'
        ? payload.error
        : 'Failed to update petty cash receipt',
    )
  }
  return payload
}

export async function deletePettyCashReceipt(id: string): Promise<{
  ok: boolean
  allocationId: string
  restoredAmount: number
  allocationStatus: string
}> {
  const res = await fetch(`/api/db/petty-cash-receipts?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(payload?.error || 'Failed to delete settlement')
  }
  return payload
}

export async function getPettyCashSettlements(allocationId?: string): Promise<PettyCashSettlement[]> {
  const url = allocationId
    ? `/api/db/petty-cash-settlements?allocationId=${allocationId}`
    : '/api/db/petty-cash-settlements'
  const res = await fetch(url)
  if (!res.ok) throw new Error('Failed to fetch petty cash settlements')
  return res.json()
}

export async function createPettyCashSettlement(data: {
  allocationId: string
  amount: number
  description: string
  proofUrl?: string
  proofName?: string
  submittedBy: string
}): Promise<PettyCashSettlement> {
  const res = await fetch('/api/db/petty-cash-settlements', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  })
  if (!res.ok) throw new Error('Failed to create petty cash settlement')
  return res.json()
}
