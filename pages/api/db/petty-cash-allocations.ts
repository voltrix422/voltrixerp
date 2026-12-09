import { NextApiRequest, NextApiResponse } from 'next'
import { prisma } from '@/lib/db'
import { appendPettyCashTopUpNote } from '@/lib/petty-cash-topup'
import { isPersonalLedgerAllocation } from '@/lib/petty-cash-personal'
import {
  allocationRefLabel,
  appendPettyCashMergeNote,
  mergePurposeText,
  samePettyCashEmployee,
} from '@/lib/petty-cash-merge'
import {
  backfillPettyCashReferenceNumbers,
  generatePettyCashReferenceNumber,
} from '@/lib/petty-cash-reference'
import {
  notifyOnPettyCashPending,
  notifyOnPettyCashReviewed,
} from '@/lib/notifications-server'

const ALLOCATION_LIST_SELECT = {
  id: true,
  referenceNumber: true,
  employeeId: true,
  employeeName: true,
  employeeRole: true,
  amount: true,
  purpose: true,
  payoutMethod: true,
  notes: true,
  status: true,
  allocatedBy: true,
  allocatedAt: true,
  settledAt: true,
  reviewedBy: true,
  reviewedAt: true,
  reviewNotes: true,
  statusResetCount: true,
} as const

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method === 'GET') {
      await backfillPettyCashReferenceNumbers()
      const allocations = await prisma.erpPettyCashAllocation.findMany({
        select: ALLOCATION_LIST_SELECT,
        orderBy: { allocatedAt: 'desc' }
      })
      return res.status(200).json(allocations)
    }

    if (req.method === 'POST') {
      const {
        employeeId,
        employeeName,
        employeeRole,
        amount,
        purpose,
        paymentProof,
        paymentProofName,
        payoutMethod,
        notes,
        allocatedBy,
        status,
      } = req.body

      if (!employeeId || !employeeName || !employeeRole || !amount || !purpose || !allocatedBy) {
        return res.status(400).json({ error: 'Missing required fields' })
      }

      const allocationStatus = status || 'active'
      const referenceNumber = await generatePettyCashReferenceNumber()
      const allocation = await prisma.erpPettyCashAllocation.create({
        data: {
          referenceNumber,
          employeeId,
          employeeName,
          employeeRole,
          amount: parseFloat(amount),
          purpose,
          payoutMethod,
          paymentProof,
          paymentProofName,
          notes: notes || '',
          allocatedBy,
          status: allocationStatus,
        }
      })

      if (allocationStatus === 'pending') {
        void notifyOnPettyCashPending(
          employeeName,
          parseFloat(amount),
          purpose,
          'allocation',
        )
      }

      return res.status(201).json(allocation)
    }

    if (req.method === 'PUT') {
      const {
        id,
        action,
        targetId,
        sourceIds,
        mergedBy,
        status,
        settledAt,
        amount,
        paymentProof,
        paymentProofName,
        payoutMethod,
        notes,
        reviewedBy,
        reviewedAt,
        reviewNotes,
        topUpAmount,
        topUpBy,
        topUpNote,
        topUpProof,
        topUpProofName,
      } = req.body

      if (action === 'merge') {
        const keepId = String(targetId || id || '').trim()
        const rawSources = Array.isArray(sourceIds) ? sourceIds : []
        const mergeSourceIds = Array.from(
          new Set(
            rawSources
              .map((value: unknown) => String(value || '').trim())
              .filter((value: string) => value && value !== keepId),
          ),
        )
        const actor = String(mergedBy || reviewedBy || 'Admin').trim() || 'Admin'

        if (!keepId) {
          return res.status(400).json({ error: 'Missing target allocation' })
        }
        if (mergeSourceIds.length === 0) {
          return res.status(400).json({ error: 'Select at least one allocation to merge' })
        }

        const target = await prisma.erpPettyCashAllocation.findUnique({ where: { id: keepId } })
        if (!target) {
          return res.status(404).json({ error: 'Target allocation not found' })
        }
        if (target.status !== 'active') {
          return res.status(400).json({ error: 'Target allocation must be active' })
        }

        const sources = await prisma.erpPettyCashAllocation.findMany({
          where: { id: { in: mergeSourceIds } },
        })
        if (sources.length !== mergeSourceIds.length) {
          return res.status(404).json({ error: 'One or more source allocations were not found' })
        }

        for (const source of sources) {
          if (source.status !== 'active') {
            return res.status(400).json({
              error: `Can only merge active allocations (${allocationRefLabel(source)} is ${source.status})`,
            })
          }
          if (!samePettyCashEmployee(target, source)) {
            return res.status(400).json({
              error: `Allocations must belong to the same person (${allocationRefLabel(source)} is ${source.employeeName})`,
            })
          }
        }

        const addedAmount = sources.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
        const sourceRefs = sources.map((row) => allocationRefLabel(row))
        const nowIso = new Date().toISOString()
        const mergeNote = appendPettyCashMergeNote(target.notes || '', {
          at: nowIso,
          by: actor,
          sourceIds: sources.map((row) => row.id),
          sourceRefs,
          addedAmount,
        })
        const nextPurpose = mergePurposeText(
          target.purpose,
          sources.map((row) => row.purpose),
        )

        const updated = await prisma.$transaction(async (tx) => {
          await tx.erpPettyCashReceipt.updateMany({
            where: { allocationId: { in: mergeSourceIds } },
            data: { allocationId: keepId },
          })

          try {
            await tx.erpFinanceRecord.updateMany({
              where: { petty_cash_allocation_id: { in: mergeSourceIds } },
              data: { petty_cash_allocation_id: keepId },
            })
          } catch {
            // Finance link update is best-effort if table/column unavailable.
          }

          for (const source of sources) {
            const sourceNote = appendPettyCashMergeNote(source.notes || '', {
              at: nowIso,
              by: actor,
              sourceIds: [source.id],
              sourceRefs: [allocationRefLabel(target)],
              addedAmount: Number(source.amount) || 0,
            })
            await tx.erpPettyCashAllocation.update({
              where: { id: source.id },
              data: {
                status: 'cancelled',
                reviewedBy: actor,
                reviewedAt: new Date(),
                reviewNotes: `Merged into ${allocationRefLabel(target)}`,
                notes: `${sourceNote}\nCancelled: merged into ${allocationRefLabel(target)} by ${actor}`,
              },
            })
          }

          return tx.erpPettyCashAllocation.update({
            where: { id: keepId },
            data: {
              amount: (Number(target.amount) || 0) + addedAmount,
              purpose: nextPurpose,
              notes: mergeNote,
            },
          })
        })

        return res.status(200).json(updated)
      }

      if (!id) {
        return res.status(400).json({ error: 'Missing allocation ID' })
      }

      if (topUpAmount !== undefined) {
        const before = await prisma.erpPettyCashAllocation.findUnique({ where: { id } })
        if (!before) {
          return res.status(404).json({ error: 'Allocation not found' })
        }
        if (before.status !== 'active') {
          return res.status(400).json({ error: 'Can only add cash to an active petty cash allocation' })
        }

        const addAmount = parseFloat(String(topUpAmount))
        if (!Number.isFinite(addAmount) || addAmount <= 0) {
          return res.status(400).json({ error: 'Top-up amount must be greater than zero' })
        }

        const actor = String(topUpBy || 'Admin').trim() || 'Admin'
        const allocation = await prisma.erpPettyCashAllocation.update({
          where: { id },
          data: {
            amount: before.amount + addAmount,
            notes: appendPettyCashTopUpNote(before.notes || '', {
              at: new Date().toISOString(),
              amount: addAmount,
              by: actor,
              note: String(topUpNote || '').trim() || undefined,
              proofUrl: topUpProof || undefined,
              proofName: topUpProofName || undefined,
            }),
          },
        })

        return res.status(200).json(allocation)
      }

      const before = await prisma.erpPettyCashAllocation.findUnique({ where: { id } })
      const resettingToPending =
        status === "pending" &&
        !!before &&
        before.status !== "pending"

      const allocation = await prisma.erpPettyCashAllocation.update({
        where: { id },
        data: {
          status,
          settledAt: status === "pending" ? null : settledAt ? new Date(settledAt) : undefined,
          amount: amount !== undefined ? parseFloat(amount) : undefined,
          payoutMethod,
          paymentProof: paymentProof === undefined ? undefined : paymentProof,
          paymentProofName: paymentProofName === undefined ? undefined : paymentProofName,
          notes,
          reviewedBy: status === "pending" && resettingToPending ? null : reviewedBy,
          reviewedAt: status === "pending" && resettingToPending ? null : reviewedAt ? new Date(reviewedAt) : undefined,
          reviewNotes: status === "pending" && resettingToPending ? null : reviewNotes,
          statusResetCount: resettingToPending
            ? (before.statusResetCount || 0) + 1
            : undefined,
        }
      })

      if (before && before.status === 'pending' && status === 'active') {
        void notifyOnPettyCashReviewed(before.employeeId, true, 'allocation')
      }
      if (before && before.status === 'pending' && status === 'rejected') {
        void notifyOnPettyCashReviewed(before.employeeId, false, 'allocation')
      }
      if (resettingToPending) {
        void notifyOnPettyCashPending(
          before.employeeName,
          before.amount,
          before.purpose,
          "allocation",
        )
      }

      return res.status(200).json(allocation)
    }

    if (req.method === "DELETE") {
      const { id } = req.query
      if (!id || typeof id !== "string") {
        return res.status(400).json({ error: "Missing allocation ID" })
      }

      await prisma.erpPettyCashReceipt.deleteMany({
        where: { allocationId: id }
      })

      await prisma.erpPettyCashAllocation.delete({
        where: { id }
      })

      return res.status(200).json({ success: true })
    }

    res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE'])
    return res.status(405).end('Method Not Allowed')
  } catch (error) {
    console.error('Petty Cash API Error:', error)
    return res.status(500).json({ error: 'Internal Server Error' })
  }
}
