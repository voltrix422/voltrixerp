"use client"
import { useState, useEffect, useRef } from "react"
import { useAuth } from "@/components/auth-provider"
import { isErpAdmin } from "@/lib/auth"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Plus, X, Search, Trash2, Phone, Mail, MapPin, Briefcase, Upload, FileText, Download, IdCard, Wallet, Eye, ChevronDown } from "lucide-react"
import { StaffKpiSection } from "@/components/hrm/staff-kpi-section"
import { StaffSalaryAdvanceModal } from "@/components/hrm/staff-salary-advance-modal"
import { MakeSalariesModal } from "@/components/hrm/make-salaries-modal"
import { StaffEmployeeDetail } from "@/components/hrm/staff-employee-detail"
import { StaffEditModal } from "@/components/hrm/staff-edit-modal"
import { fetchSalaryAdvanceSummary, recoverSalaryAdvances } from "@/lib/hrm-salary-advances"
import {
  buildEffectiveSalaryAdjustments,
  calculateProRatedSalary,
  computeNetSalary,
  effectiveStaffEobiAmount,
  effectiveStaffMedicalAmount,
  effectiveStaffTaxAmount,
  monthDateBounds,
  normalizeStaffPayLines,
  payPeriodLabel,
  periodStartForJoinDate,
  resolveBasicSalary,
  type StaffPayLine,
} from "@/lib/hrm-salary-calc"
import { CrmExcelExportButton } from "@/components/crm/crm-excel-export-button"
import { downloadStaffExcel } from "@/lib/hrm-excel-export"
import {
  dataUrlToFile,
  isStoredUrl,
  staffDocHref,
  storedDocPayload,
  uploadStaffFile,
} from "@/lib/hrm-staff-files"

const STORAGE_KEY = "erp_hrm_staff"
const DB_NAME = "erp_hrm_db"
const DB_VERSION = 1
const DOCS_STORE = "documents"

interface StaffDocument {
  name: string
  data: string
  url?: string
  type: string
  size: number
}

interface StaffWarning {
  level: 0 | 1 | 2 | 3
  message: string
  date: string
  pointsAtWarning: number
}

interface StaffMember {
  id: string
  name: string
  role: string
  department: string
  email: string
  phone: string
  address: string
  salary: number
  employment_type?: string
  basic_salary?: number
  medical_allowance?: number
  medical_enabled?: boolean
  tax_amount?: number
  tax_enabled?: boolean
  eobi_amount?: number
  eobi_enabled?: boolean
  custom_allowances?: StaffPayLine[]
  custom_deductions?: StaffPayLine[]
  currency: string
  join_date: string
  status: "active" | "inactive"
  notes: string
  photo_url: string // Will be loaded from IndexedDB
  documents: StaffDocument[]
  points: number
  warnings: StaffWarning[]
  last_reset?: string
  created_by: string
  created_at: string
  bank_name?: string
  bank_account_number?: string
  bank_account_title?: string
}

const DEPARTMENTS = ["Management", "Engineering", "Sales", "Finance", "HR", "Operations", "Marketing", "Support", "Other"]
const CURRENCIES = ["USD", "PKR", "EUR", "GBP", "AED"]
const EMPLOYMENT_TYPES = ["Permanent", "Contract", "Probation", "Part-time", "Intern", "Consultant"]

function newPayLine(label = "", amount = ""): StaffPayLine & { amountInput?: string } {
  return {
    id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    label,
    amount: parseFloat(amount) || 0,
    enabled: true,
  }
}

// IndexedDB helpers
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB not available'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
    request.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains(DOCS_STORE)) {
        db.createObjectStore(DOCS_STORE)
      }
    }
  })
}

async function saveDocuments(staffId: string, docs: StaffDocument[]) {
  try {
    const db = await openDB()
    const tx = db.transaction(DOCS_STORE, "readwrite")
    const store = tx.objectStore(DOCS_STORE)
    store.put(docs, staffId)
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch (error) {
    console.error("Error saving documents:", error)
    throw error
  }
}

async function loadDocuments(staffId: string): Promise<StaffDocument[]> {
  try {
    const db = await openDB()
    const tx = db.transaction(DOCS_STORE, "readonly")
    const store = tx.objectStore(DOCS_STORE)
    return new Promise((resolve) => {
      const request = store.get(staffId)
      request.onsuccess = () => resolve(request.result || [])
      request.onerror = () => resolve([])
    })
  } catch (error) {
    console.error("Error loading documents:", error)
    return []
  }
}

async function savePhoto(staffId: string, photoData: string) {
  try {
    const db = await openDB()
    const tx = db.transaction(DOCS_STORE, "readwrite")
    const store = tx.objectStore(DOCS_STORE)
    store.put(photoData, `${staffId}_photo`)
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch (error) {
    console.error("Error saving photo:", error)
    throw error
  }
}

async function loadPhoto(staffId: string): Promise<string> {
  try {
    const db = await openDB()
    const tx = db.transaction(DOCS_STORE, "readonly")
    const store = tx.objectStore(DOCS_STORE)
    return new Promise((resolve) => {
      const request = store.get(`${staffId}_photo`)
      request.onsuccess = () => resolve(request.result || "")
      request.onerror = () => resolve("")
    })
  } catch (error) {
    console.error("Error loading photo:", error)
    return ""
  }
}

async function persistStaffMedia(staffId: string, docs: StaffDocument[], photoUrl: string) {
  const payload = {
    id: staffId,
    documents: storedDocPayload(docs),
    photo_url: isStoredUrl(photoUrl) ? photoUrl : "",
  }
  const res = await fetch("/api/hrm/staff", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || "Failed to save documents")
  }
}

async function migrateLocalStaffMedia(member: any): Promise<{ documents: StaffDocument[]; photo_url: string }> {
  const serverDocs: StaffDocument[] = Array.isArray(member.documents) ? member.documents : []
  const serverPhoto = isStoredUrl(member.photo_url) ? member.photo_url : ""
  const localDocs = await loadDocuments(member.id)
  const localPhoto = await loadPhoto(member.id)

  let docs: StaffDocument[] = serverDocs.map((d) => {
    const href = staffDocHref(d)
    return { ...d, url: d.url || (isStoredUrl(href) ? href : ""), data: href }
  })
  let photo_url = serverPhoto
  let changed = false

  for (const local of localDocs) {
    const href = staffDocHref(local)
    const hasSameNameOnServer = docs.some((d) => d.name === local.name && isStoredUrl(staffDocHref(d)))
    if (hasSameNameOnServer) continue
    if (isStoredUrl(href)) {
      if (!docs.some((d) => staffDocHref(d) === href)) {
        docs.push({ ...local, url: href, data: href })
        changed = true
      }
      continue
    }
    if (!local.data?.startsWith("data:")) continue
    try {
      const file = dataUrlToFile(local.data, local.name || "document", local.type)
      const url = await uploadStaffFile(file, "staff-docs")
      docs.push({ name: local.name || file.name, url, data: url, type: local.type || file.type, size: local.size || file.size })
      changed = true
    } catch (err) {
      console.error("Could not upload local document", local.name, err)
      docs.push(local)
    }
  }

  if (!photo_url && localPhoto?.startsWith("data:")) {
    const file = dataUrlToFile(localPhoto, "photo.jpg", "image/jpeg")
    photo_url = await uploadStaffFile(file, "staff-photos")
    changed = true
  } else if (!photo_url && isStoredUrl(localPhoto)) {
    photo_url = localPhoto
    changed = true
  }

  if (changed) {
    try {
      await persistStaffMedia(member.id, docs, photo_url)
      await saveDocuments(member.id, docs)
      if (photo_url) await savePhoto(member.id, photo_url)
    } catch (err) {
      console.error("Could not copy local HRM files to server:", err)
    }
  }

  if (!photo_url) photo_url = serverPhoto || (isStoredUrl(localPhoto) || localPhoto?.startsWith("data:") ? localPhoto : "")
  if (docs.length === 0 && localDocs.length) {
    docs = localDocs
  }
  return { documents: docs, photo_url: photo_url || "" }
}

async function deleteDocuments(staffId: string) {
  try {
    const db = await openDB()
    const tx = db.transaction(DOCS_STORE, "readwrite")
    const store = tx.objectStore(DOCS_STORE)
    store.delete(staffId)
    store.delete(`${staffId}_photo`)
  } catch {
    // ignore
  }
}

export function HrmManager() {
  const { user } = useAuth()
  const [staff, setStaff] = useState<StaffMember[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [viewMember, setViewMember] = useState<StaffMember | null>(null)
  const [editingMember, setEditingMember] = useState<StaffMember | null>(null)
  const [lightboxPhoto, setLightboxPhoto] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [filterDept, setFilterDept] = useState("All")
  const [filterStatus, setFilterStatus] = useState("All")
  const [filterPay, setFilterPay] = useState<"All" | "paid" | "unpaid">("All")
  const [filterOpen, setFilterOpen] = useState(false)
  const [showResetConfirm, setShowResetConfirm] = useState(false)
  const [showResetSuccess, setShowResetSuccess] = useState(false)
  const [showSalarySlip, setShowSalarySlip] = useState(false)
  const [showSalarySlipSuccess, setShowSalarySlipSuccess] = useState(false)
  const [showSalaryHistory, setShowSalaryHistory] = useState(false)
  const [salarySlips, setSalarySlips] = useState<any[]>([])
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7))
  const [salaryAdjustments, setSalaryAdjustments] = useState<{ id: string; type: 'add' | 'deduct'; amount: string; label: string }[]>([])
  const [newAdjustment, setNewAdjustment] = useState({ type: 'add' as 'add' | 'deduct', amount: '', label: '' })
  const [payPeriodMode, setPayPeriodMode] = useState<"full_month" | "custom_range">("full_month")
  const [periodFrom, setPeriodFrom] = useState("")
  const [periodTo, setPeriodTo] = useState("")
  const [deductAdvance, setDeductAdvance] = useState(false)
  const [allSalarySlips, setAllSalarySlips] = useState<any[]>([])
  const [payrollMonth, setPayrollMonth] = useState(new Date().toISOString().slice(0, 7))
  const [showPayrollHistory, setShowPayrollHistory] = useState(false)
  const [exportingStaff, setExportingStaff] = useState(false)
  const [makeSalariesInitialMonth, setMakeSalariesInitialMonth] = useState<string | undefined>()
  const [advanceByStaff, setAdvanceByStaff] = useState<Record<string, number>>({})
  const [showAdvanceModal, setShowAdvanceModal] = useState(false)
  const [showMakeSalariesModal, setShowMakeSalariesModal] = useState(false)

  async function refreshAdvanceSummary() {
    try {
      const summary = await fetchSalaryAdvanceSummary()
      const map: Record<string, number> = {}
      for (const row of summary) {
        map[row.staffId] = row.outstanding
      }
      setAdvanceByStaff(map)
    } catch {
      setAdvanceByStaff({})
    }
  }

  function periodStartForMember(member: StaffMember, month: string): string {
    return periodStartForJoinDate(month, member.join_date)
  }

  function resolveSalarySlipFigures(member: StaffMember) {
    const outstandingAdvance = advanceByStaff[member.id] || 0
    const payableBase = resolveBasicSalary(member.salary, member.basic_salary)
    const proRate =
      payPeriodMode === "custom_range" && periodFrom && periodTo
        ? calculateProRatedSalary(payableBase, periodFrom, periodTo)
        : null
    const effectiveBase = proRate?.amount ?? payableBase
    const effectiveAdjustments = buildEffectiveSalaryAdjustments(salaryAdjustments, {
      deductAdvance,
      outstandingAdvance,
      taxAmount: Number(member.tax_amount) || 0,
      taxEnabled: Boolean(member.tax_enabled),
      eobiAmount: Number(member.eobi_amount) || 0,
      eobiEnabled: Boolean(member.eobi_enabled),
      medicalAllowance: Number(member.medical_allowance) || 0,
      medicalEnabled: Boolean(member.medical_enabled),
      customAllowances: member.custom_allowances,
      customDeductions: member.custom_deductions,
    })
    const netSalary = computeNetSalary(effectiveBase, effectiveAdjustments)
    const payPeriodText = payPeriodLabel(selectedMonth, payPeriodMode, periodFrom, periodTo)
    return { outstandingAdvance, proRate, effectiveBase, effectiveAdjustments, netSalary, payPeriodText }
  }

  function mergeStaffLocal(memberId: string, saved: Partial<StaffMember>) {
    setStaff(prev =>
      prev.map(s =>
        s.id === memberId
          ? { ...s, ...saved, documents: s.documents, photo_url: s.photo_url }
          : s,
      ),
    )
    setViewMember(prev =>
      prev && prev.id === memberId
        ? { ...prev, ...saved, documents: prev.documents, photo_url: prev.photo_url }
        : prev,
    )
  }

  function openSalarySlipModal() {
    if (!viewMember) return
    const month = new Date().toISOString().slice(0, 7)
    const bounds = monthDateBounds(month)
    setSelectedMonth(month)
    setPayPeriodMode("full_month")
    setPeriodFrom(periodStartForMember(viewMember, month))
    setPeriodTo(bounds.to)
    setSalaryAdjustments([])
    setNewAdjustment({ type: "add", amount: "", label: "" })
    setDeductAdvance((advanceByStaff[viewMember.id] || 0) > 0)
    setShowSalarySlip(true)
  }

  function resetSalarySlipModal() {
    setShowSalarySlip(false)
    setSalaryAdjustments([])
    setNewAdjustment({ type: "add", amount: "", label: "" })
    setPayPeriodMode("full_month")
    setPeriodFrom("")
    setPeriodTo("")
    setDeductAdvance(false)
  }

  function handleSalaryMonthChange(month: string) {
    setSelectedMonth(month)
    if (viewMember) {
      setPeriodFrom(periodStartForMember(viewMember, month))
      setPeriodTo(monthDateBounds(month).to)
    }
  }

  // Fetch salary slips for staff member
  async function fetchSalarySlips(staffName: string) {
    try {
      const response = await fetch(`/api/hrm/salary-slips?staffName=${encodeURIComponent(staffName)}`)
      if (response.ok) {
        const slips = await response.json()
        setSalarySlips(slips)
      } else {
        throw new Error('Database fetch failed')
      }
    } catch (error) {
      console.warn('Database fetch failed, using localStorage fallback:', error)
      // Fallback to localStorage
      const allSlips = JSON.parse(localStorage.getItem('salary_slips') || '[]')
      const staffSlips = allSlips.filter((slip: any) => slip.staffName === staffName)
      setSalarySlips(staffSlips)
    }
  }

  async function fetchAllSalarySlips() {
    try {
      const response = await fetch('/api/hrm/salary-slips')
      if (response.ok) {
        const slips = await response.json()
        setAllSalarySlips(slips)
      }
    } catch {}
  }

  function monthLabel(month: string) {
    return new Date(month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  }

  // Generate PDF for existing salary slip
  async function generateSalarySlipPDF(slip: any, staffName: string) {
    try {
      const { jsPDF } = await import('jspdf')
      const doc = new jsPDF()
      
      // Set up colors
      const primaryColor = [31, 172, 166] // #1faca6
      const darkColor = [20, 143, 139] // Darker teal
      const textColor = [40, 40, 40]
      const lightGray = [248, 250, 252]
      const borderColor = [226, 232, 240]
      
      // Add elegant header background with gradient effect
      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
      doc.rect(0, 0, 210, 55, 'F')
      
      // Add logo (if available)
      try {
        const logoImg = new Image()
        logoImg.src = '/logo.png'
        await new Promise((resolve) => {
          logoImg.onload = resolve
          logoImg.onerror = resolve
        })
        if (logoImg.complete && logoImg.naturalHeight !== 0) {
          doc.addImage(logoImg, 'PNG', 15, 10, 35, 35)
        }
      } catch (e) {
        console.log('Logo not loaded')
      }
      
      // Company Information (Left side)
      doc.setTextColor(255, 255, 255)
      doc.setFontSize(16)
      doc.setFont('helvetica', 'bold')
      doc.text('VOLTRIX BATTERIES', 55, 18)
      
      doc.setFontSize(7)
      doc.setFont('helvetica', 'normal')
      doc.text('Head Office', 55, 24)
      doc.text('Plot # 73, Street 14, Industrial Area I-9/2, Islamabad', 55, 29)
      doc.text('Phone: 051-8731661 | Mobile: +92 303 4927779', 55, 34)
      doc.text('Email: sale@voltrixbatteries.com', 55, 39)
      
      // SALARY SLIP title (Right side)
      doc.setFontSize(22)
      doc.setFont('helvetica', 'bold')
      doc.text('SALARY SLIP', 205, 30, { align: 'right' })
      
      doc.setFontSize(9)
      doc.setFont('helvetica', 'normal')
      doc.text(new Date(slip.month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), 205, 38, { align: 'right' })
      
      // Reset text color
      doc.setTextColor(textColor[0], textColor[1], textColor[2])
      
      // Decorative line under header
      doc.setLineWidth(0.5)
      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
      doc.line(15, 60, 195, 60)
      
      // Employee Information Section
      doc.setFillColor(lightGray[0], lightGray[1], lightGray[2])
      doc.roundedRect(15, 68, 180, 60, 2, 2, 'F')
      
      // Section header
      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
      doc.rect(15, 68, 180, 8, 'F')
      doc.setTextColor(255, 255, 255)
      doc.setFontSize(10)
      doc.setFont('helvetica', 'bold')
      doc.text('EMPLOYEE INFORMATION', 20, 73)
      
      // Employee details
      doc.setTextColor(textColor[0], textColor[1], textColor[2])
      doc.setFontSize(9)
      doc.setFont('helvetica', 'bold')
      
      // Left column
      doc.text('Employee Name:', 20, 83)
      doc.text('Role:', 20, 91)
      doc.text('Department:', 20, 99)
      doc.text('Employee Status:', 20, 107)
      
      // Left column values
      doc.setFont('helvetica', 'normal')
      doc.text(slip.staffName, 60, 83)
      doc.text(slip.staffRole, 60, 91)
      doc.text(slip.staffDepartment, 60, 99)
      doc.text('Active', 60, 107)
      
      // Right column
      doc.setFont('helvetica', 'bold')
      doc.text('Pay Period:', 120, 83)
      doc.text('Generated On:', 120, 91)
      doc.text('Currency:', 120, 99)
      
      // Right column values
      doc.setFont('helvetica', 'normal')
      doc.text(new Date(slip.month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), 155, 83)
      doc.text(new Date(slip.generatedDate).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }), 155, 91)
      doc.text(slip.currency, 155, 99)
      
      // Bank Details (if available)
      if (slip.bankName || slip.bankAccountNumber) {
        doc.setFont('helvetica', 'bold')
        doc.text('Bank Name:', 20, 115)
        doc.text('Account Number:', 20, 123)
        doc.setFont('helvetica', 'normal')
        doc.text(slip.bankName || '—', 60, 115)
        doc.text(slip.bankAccountNumber || '—', 60, 123)
        if (slip.bankAccountTitle) {
          doc.setFont('helvetica', 'bold')
          doc.text('Account Title:', 120, 115)
          doc.setFont('helvetica', 'normal')
          doc.text(slip.bankAccountTitle, 155, 115)
        }
      }
      
      // Salary Breakdown Section
      let currentY = (slip.bankName || slip.bankAccountNumber) ? 140 : 125
      
      // Base Salary
      doc.setFillColor(lightGray[0], lightGray[1], lightGray[2])
      doc.roundedRect(15, currentY, 180, 12, 2, 2, 'F')
      
      doc.setFontSize(11)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(textColor[0], textColor[1], textColor[2])
      doc.text('BASE SALARY', 20, currentY + 8)
      doc.setFontSize(12)
      doc.text(`${slip.currency} ${slip.baseSalary.toLocaleString()}`, 190, currentY + 8, { align: 'right' })
      
      currentY += 20
      
      // Adjustments Section
      if (slip.adjustments && slip.adjustments.length > 0) {
        // Adjustments header
        doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
        doc.rect(15, currentY, 180, 8, 'F')
        doc.setTextColor(255, 255, 255)
        doc.setFontSize(10)
        doc.setFont('helvetica', 'bold')
        doc.text('SALARY ADJUSTMENTS', 20, currentY + 5)
        
        currentY += 12
        doc.setTextColor(textColor[0], textColor[1], textColor[2])
        
        slip.adjustments.forEach((adj: any, index: number) => {
          const amount = parseFloat(adj.amount)
          const isAddition = adj.type === 'add'
          
          // Alternating row background
          if (index % 2 === 0) {
            doc.setFillColor(252, 252, 252)
            doc.rect(15, currentY - 4, 180, 9, 'F')
          }
          
          doc.setFontSize(9)
          doc.setFont('helvetica', 'normal')
          doc.text(adj.label, 20, currentY)
          
          // Amount with color coding
          doc.setFont('helvetica', 'bold')
          if (isAddition) {
            doc.setTextColor(34, 197, 94) // Green
            doc.text(`+ ${slip.currency} ${amount.toLocaleString()}`, 190, currentY, { align: 'right' })
          } else {
            doc.setTextColor(239, 68, 68) // Red
            doc.text(`- ${slip.currency} ${amount.toLocaleString()}`, 190, currentY, { align: 'right' })
          }
          doc.setTextColor(textColor[0], textColor[1], textColor[2])
          
          currentY += 9
        })
        
        currentY += 5
      }
      
      // Divider line
      doc.setLineWidth(0.5)
      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
      doc.line(15, currentY, 195, currentY)
      currentY += 10
      
      // Net Salary Section - Highlighted Box
      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
      doc.roundedRect(15, currentY, 180, 20, 2, 2, 'F')
      
      doc.setTextColor(255, 255, 255)
      doc.setFontSize(13)
      doc.setFont('helvetica', 'bold')
      doc.text('NET SALARY (TOTAL PAYABLE)', 20, currentY + 13)
      doc.setFontSize(16)
      doc.text(`${slip.currency} ${slip.netSalary.toLocaleString()}`, 190, currentY + 13, { align: 'right' })
      
      // Reset text color
      doc.setTextColor(textColor[0], textColor[1], textColor[2])
      
      // Important Note Section
      currentY += 35
      doc.setFillColor(255, 251, 235) // Light yellow
      doc.roundedRect(15, currentY, 180, 20, 2, 2, 'F')
      doc.setDrawColor(251, 191, 36) // Yellow border
      doc.setLineWidth(0.5)
      doc.roundedRect(15, currentY, 180, 20, 2, 2, 'S')
      
      doc.setFontSize(8)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(146, 64, 14) // Brown text
      doc.text('IMPORTANT NOTE:', 20, currentY + 7)
      doc.setFont('helvetica', 'normal')
      doc.text('This salary slip is computer-generated and does not require a signature.', 20, currentY + 12)
      doc.text('Please verify all details and contact HR for any discrepancies.', 20, currentY + 16)
      
      // Footer section with company info
      doc.setTextColor(textColor[0], textColor[1], textColor[2])
      doc.setLineWidth(0.3)
      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
      doc.line(15, 270, 195, 270)
      
      doc.setFontSize(8)
      doc.setFont('helvetica', 'italic')
      doc.setTextColor(100, 100, 100)
      doc.text('Voltrix Batteries - Human Resources Management System', 105, 276, { align: 'center' })
      doc.text('Head Office: Plot # 73, Street 14, Industrial Area I-9/2, Islamabad', 105, 281, { align: 'center' })
      doc.text('Phone: 051-8731661 | Mobile: +92 303 4927779 | Email: sale@voltrixbatteries.com', 105, 286, { align: 'center' })
      
      // Save and download
      const pdfBlob = doc.output('blob')
      const url = URL.createObjectURL(pdfBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Salary-Slip-${staffName.replace(/\s+/g, '-')}-${slip.month}.pdf`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      
    } catch (error) {
      console.error('Error generating PDF:', error)
      alert('Error generating salary slip. Please try again.')
    }
  }

  // form
  const [name, setName] = useState("")
  const [role, setRole] = useState("")
  const [department, setDepartment] = useState("Management")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [address, setAddress] = useState("")
  const [salary, setSalary] = useState("")
  const [taxAmount, setTaxAmount] = useState("")
  const [taxEnabled, setTaxEnabled] = useState(false)
  const [eobiAmount, setEobiAmount] = useState("")
  const [eobiEnabled, setEobiEnabled] = useState(false)
  const [employmentType, setEmploymentType] = useState("Permanent")
  const [basicSalary, setBasicSalary] = useState("")
  const [medicalAllowance, setMedicalAllowance] = useState("")
  const [medicalEnabled, setMedicalEnabled] = useState(false)
  const [customAllowances, setCustomAllowances] = useState<StaffPayLine[]>([])
  const [customDeductions, setCustomDeductions] = useState<StaffPayLine[]>([])
  const [currency, setCurrency] = useState("USD")
  const [deletingSlipId, setDeletingSlipId] = useState<string | null>(null)
  const [togglingPayKey, setTogglingPayKey] = useState<string | null>(null)
  const [joinDate, setJoinDate] = useState("")
  const [status, setStatus] = useState<"active" | "inactive">("active")
  const [notes, setNotes] = useState("")
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreview, setPhotoPreview] = useState("")
  const [bankName, setBankName] = useState("")
  const [bankAccountNumber, setBankAccountNumber] = useState("")
  const [bankAccountTitle, setBankAccountTitle] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  const docFileRef = useRef<HTMLInputElement>(null)

  // documents
  const [documents, setDocuments] = useState<{ file: File; name: string }[]>([])
  const [newDocName, setNewDocName] = useState("")
  const pendingDocFileRef = useRef<File | null>(null)

  function handleDocFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (!files.length) return
    const file = files[0]
    const name = newDocName.trim() || file.name.replace(/\.[^.]+$/, "")
    setDocuments(prev => [...prev, { file, name }])
    setNewDocName("")
    pendingDocFileRef.current = null
    e.target.value = ""
  }

  function updateDocName(index: number, name: string) {
    setDocuments(prev => prev.map((d, i) => i === index ? { ...d, name } : d))
  }

  function removeDoc(index: number) {
    setDocuments(prev => prev.filter((_, i) => i !== index))
  }

  function handlePendingUpload() {
    if (!newDocName.trim()) {
      alert("Please enter a document name first")
      return
    }
    docFileRef.current?.click()
  }

  function openEditForm(member: StaffMember) {
    setEditingMember(member)
    setName(member.name)
    setRole(member.role)
    setDepartment(member.department)
    setEmail(member.email)
    setPhone(member.phone)
    setAddress(member.address)
    setSalary(member.salary.toString())
    setEmploymentType(member.employment_type || "Permanent")
    setBasicSalary(member.basic_salary ? String(member.basic_salary) : "")
    setMedicalAllowance(member.medical_allowance ? String(member.medical_allowance) : "")
    setMedicalEnabled(Boolean(member.medical_enabled))
    setTaxAmount(member.tax_amount ? String(member.tax_amount) : "")
    setTaxEnabled(Boolean(member.tax_enabled))
    setEobiAmount(member.eobi_amount ? String(member.eobi_amount) : "")
    setEobiEnabled(Boolean(member.eobi_enabled))
    setCustomAllowances(normalizeStaffPayLines(member.custom_allowances))
    setCustomDeductions(normalizeStaffPayLines(member.custom_deductions))
    setCurrency(member.currency)
    setJoinDate(member.join_date)
    setStatus(member.status)
    setNotes(member.notes)
    setBankName(member.bank_name || "")
    setBankAccountNumber(member.bank_account_number || "")
    setBankAccountTitle(member.bank_account_title || "")
    setPhotoPreview(member.photo_url)
    setDocuments([]) // Existing docs will be shown separately
    setShowForm(true)
    setViewMember(null)
  }

  useEffect(() => {
    async function init() {
      try {
        const res = await fetch('/api/hrm/staff')
        const staffData = await res.json()
        const staffWithDocs = await Promise.all(
          staffData.map(async (s: any) => {
            try {
              const media = await migrateLocalStaffMedia(s)
              return { ...s, ...media }
            } catch (err) {
              console.error("HRM document load failed for", s?.name, err)
              const localDocs = await loadDocuments(s.id)
              const localPhoto = await loadPhoto(s.id)
              return {
                ...s,
                documents: (Array.isArray(s.documents) && s.documents.length ? s.documents : localDocs),
                photo_url: s.photo_url || localPhoto || "",
              }
            }
          })
        )
        setStaff(staffWithDocs)
        await fetchAllSalarySlips()
        await refreshAdvanceSummary()
      } catch (error) {
        console.error('Failed to load staff:', error)
      } finally {
        setLoading(false)
      }
    }
    init()
  }, [])

  useEffect(() => {
    if (viewMember) fetchSalarySlips(viewMember.name)
  }, [viewMember?.id])

  const activeStaff = staff.filter(s => s.status === "active")
  const uniqueAllSalarySlips = Object.values(
    allSalarySlips.reduce<Record<string, any>>((acc, slip: any) => {
      const localId = String(slip.staffLocalId || "").trim()
      const nameKey = String(slip.staffName || "").trim().toLowerCase()
      const key = `${localId || nameKey}__${String(slip.month || "")}`
      const prev = acc[key]
      const prevDate = new Date(prev?.generatedDate || prev?.createdAt || 0).getTime()
      const currDate = new Date(slip?.generatedDate || slip?.createdAt || 0).getTime()
      if (!prev || currDate >= prevDate) acc[key] = slip
      return acc
    }, {})
  )
  /** Only explicit finalized slips count as paid (draft / empty status do not). */
  const isSlipFinalized = (slip: any) => String(slip?.status || "").toLowerCase() === "finalized"
  const finalizedSalarySlips = uniqueAllSalarySlips.filter(isSlipFinalized)
  const monthFinalizedSlips = finalizedSalarySlips.filter((slip: any) => slip.month === payrollMonth)

  function slipMatchesStaff(slip: any, member: StaffMember) {
    const localId = String(slip.staffLocalId || "").trim()
    if (localId && localId === member.id) return true
    const slipName = String(slip.staffName || "").trim().toLowerCase()
    const memberName = String(member.name || "").trim().toLowerCase()
    return Boolean(slipName && memberName && slipName === memberName)
  }

  function isStaffPaidForMonth(member: StaffMember) {
    return monthFinalizedSlips.some(slip => slipMatchesStaff(slip, member))
  }

  const monthPaidStaff = activeStaff.filter(isStaffPaidForMonth)
  const monthPaidStaffIds = new Set(monthPaidStaff.map(s => s.id))
  const monthPaidSlips = monthPaidStaff
    .map(member => monthFinalizedSlips.find(slip => slipMatchesStaff(slip, member)))
    .filter(Boolean) as any[]
  const monthPaidTotal = monthPaidSlips.reduce((sum: number, slip: any) => sum + (Number(slip.netSalary) || 0), 0)
  const monthPaidCount = monthPaidStaff.length
  const monthUnpaidCount = Math.max(0, activeStaff.length - monthPaidCount)

  const filtered = staff.filter(s => {
    const q = search.toLowerCase()
    const matchSearch = !search || s.name.toLowerCase().includes(q) || s.role.toLowerCase().includes(q) || s.email.toLowerCase().includes(q)
    const matchDept = filterDept === "All" || s.department === filterDept
    const matchStatus = filterStatus === "All" || s.status === filterStatus
    const paid = monthPaidStaffIds.has(s.id)
    const matchPay =
      filterPay === "All" ||
      (filterPay === "paid" && paid) ||
      (filterPay === "unpaid" && !paid)
    return matchSearch && matchDept && matchStatus && matchPay
  })
  const payrollHistoryByMonth = uniqueAllSalarySlips.reduce<Record<string, any[]>>((acc, slip: any) => {
    const key = String(slip.month || "")
    if (!acc[key]) acc[key] = []
    acc[key].push(slip)
    return acc
  }, {})
  const sortedPayrollMonths = Object.keys(payrollHistoryByMonth).sort((a, b) => b.localeCompare(a))
  const uniqueStaffSalarySlips = Object.values(
    salarySlips.reduce<Record<string, any>>((acc, slip: any) => {
      const key = String(slip.month || "")
      const prev = acc[key]
      const prevDate = new Date(prev?.generatedDate || prev?.createdAt || 0).getTime()
      const currDate = new Date(slip?.generatedDate || slip?.createdAt || 0).getTime()
      if (!prev || currDate >= prevDate) acc[key] = slip
      return acc
    }, {})
  ).sort((a: any, b: any) => String(b.month || "").localeCompare(String(a.month || "")))

  function openMakeSalaries(month?: string) {
    setMakeSalariesInitialMonth(month || payrollMonth)
    setShowMakeSalariesModal(true)
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setPhotoFile(file)
    setPhotoPreview(URL.createObjectURL(file))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name || !role) return
    setSaving(true)

    try {
      const existingDocs: StaffDocument[] = []
      for (const d of editingMember?.documents || []) {
        const href = staffDocHref(d)
        if (isStoredUrl(href)) {
          existingDocs.push({ ...d, url: href, data: href })
          continue
        }
        if (d.data?.startsWith("data:")) {
          const file = dataUrlToFile(d.data, d.name || "document", d.type)
          const url = await uploadStaffFile(file, "staff-docs")
          existingDocs.push({ name: d.name || file.name, url, data: url, type: d.type || file.type, size: d.size || file.size })
          continue
        }
        existingDocs.push(d)
      }

      const uploadedDocs: StaffDocument[] = []
      for (const { file, name: docName } of documents) {
        const url = await uploadStaffFile(file, "staff-docs")
        uploadedDocs.push({
          name: docName || file.name,
          url,
          data: url,
          type: file.type,
          size: file.size,
        })
      }
      const allDocs = [...existingDocs, ...uploadedDocs]

      let photo_url = isStoredUrl(photoPreview)
        ? photoPreview
        : (isStoredUrl(editingMember?.photo_url) ? editingMember!.photo_url : "")
      if (photoFile) {
        photo_url = await uploadStaffFile(photoFile, "staff-photos")
      } else if (photoPreview?.startsWith("data:")) {
        photo_url = await uploadStaffFile(dataUrlToFile(photoPreview, "photo.jpg", "image/jpeg"), "staff-photos")
      }

      const staffData = {
        id: editingMember?.id,
        name, role, department, email, phone, address,
        salary: parseFloat(salary) || 0,
        employment_type: employmentType,
        basic_salary: parseFloat(basicSalary) || 0,
        medical_allowance: parseFloat(medicalAllowance) || 0,
        medical_enabled: medicalEnabled,
        tax_amount: parseFloat(taxAmount) || 0,
        tax_enabled: taxEnabled,
        eobi_amount: parseFloat(eobiAmount) || 0,
        eobi_enabled: eobiEnabled,
        custom_allowances: customAllowances.map(l => ({
          id: l.id,
          label: l.label.trim() || "Allowance",
          amount: Math.max(0, Number(l.amount) || 0),
          enabled: l.enabled !== false,
        })),
        custom_deductions: customDeductions.map(l => ({
          id: l.id,
          label: l.label.trim() || "Deduction",
          amount: Math.max(0, Number(l.amount) || 0),
          enabled: l.enabled !== false,
        })),
        currency, joinDate, status, notes,
        bank_name: bankName,
        bank_account_number: bankAccountNumber,
        bank_account_title: bankAccountTitle,
        createdBy: editingMember?.created_by || user?.name || "Unknown",
        createdAt: editingMember?.created_at || new Date().toISOString(),
        photo_url,
        documents: storedDocPayload(allDocs),
      }
      const res = await fetch('/api/hrm/staff', {
        method: editingMember ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(staffData)
      })
      const savedMember = await res.json()
      if (!res.ok) {
        throw new Error(savedMember?.details || savedMember?.error || "Failed to save staff member")
      }

      const memberId = savedMember.id || editingMember?.id
      try {
        if (photo_url) await savePhoto(memberId, photo_url)
        await saveDocuments(memberId, allDocs)
      } catch (dbError) {
        console.warn("IndexedDB not available, files are already on the server:", dbError)
      }

      const nextMember = { ...savedMember, documents: allDocs, photo_url: photo_url || savedMember.photo_url || "" }
      const updated = editingMember
        ? staff.map(s => s.id === memberId ? nextMember : s)
        : [nextMember, ...staff]

      setStaff(updated)
      if (viewMember?.id === memberId) setViewMember(nextMember)
      resetForm()
    } catch (error) {
      console.error("Error saving staff:", error)
      alert(error instanceof Error ? error.message : "Failed to save staff member. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  function resetForm() {
    setName(""); setRole(""); setDepartment("Management"); setEmail("")
    setPhone(""); setAddress(""); setSalary(""); setTaxAmount(""); setTaxEnabled(false)
    setEobiAmount(""); setEobiEnabled(false)
    setEmploymentType("Permanent"); setBasicSalary(""); setMedicalAllowance(""); setMedicalEnabled(false)
    setCustomAllowances([]); setCustomDeductions([]); setCurrency("USD")
    setJoinDate(""); setStatus("active"); setNotes("")
    setBankName(""); setBankAccountNumber(""); setBankAccountTitle("")
    setPhotoFile(null); setPhotoPreview(""); setShowForm(false)
    setDocuments([])
    setNewDocName("")
    setEditingMember(null)
  }

  async function patchStaffPay(member: StaffMember, key: string, body: Record<string, unknown>) {
    setTogglingPayKey(key)
    try {
      const res = await fetch("/api/hrm/staff", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: member.id, ...body }),
      })
      if (!res.ok) throw new Error("Failed to update pay setting")
      const saved = await res.json()
      mergeStaffLocal(member.id, {
        ...saved,
        employment_type: saved.employment_type || member.employment_type || "Permanent",
        basic_salary: Number(saved.basic_salary) || 0,
        medical_allowance: Number(saved.medical_allowance) || 0,
        medical_enabled: Boolean(saved.medical_enabled),
        tax_amount: Number(saved.tax_amount) || 0,
        tax_enabled: Boolean(saved.tax_enabled),
        eobi_amount: Number(saved.eobi_amount) || 0,
        eobi_enabled: Boolean(saved.eobi_enabled),
        custom_allowances: normalizeStaffPayLines(saved.custom_allowances),
        custom_deductions: normalizeStaffPayLines(saved.custom_deductions),
      })
    } catch (error) {
      console.error("Error updating pay setting:", error)
      alert("Failed to update pay setting. Please try again.")
    } finally {
      setTogglingPayKey(null)
    }
  }

  async function handleToggleStaffTax(member: StaffMember, nextEnabled: boolean) {
    await patchStaffPay(member, "tax", {
      tax_enabled: nextEnabled,
      tax_amount: Number(member.tax_amount) || 0,
    })
  }

  async function handleToggleStaffEobi(member: StaffMember, nextEnabled: boolean) {
    await patchStaffPay(member, "eobi", {
      eobi_enabled: nextEnabled,
      eobi_amount: Number(member.eobi_amount) || 0,
    })
  }

  async function handleToggleStaffMedical(member: StaffMember, nextEnabled: boolean) {
    await patchStaffPay(member, "medical", {
      medical_enabled: nextEnabled,
      medical_allowance: Number(member.medical_allowance) || 0,
    })
  }

  async function handleToggleCustomAllowance(member: StaffMember, lineId: string, enabled: boolean) {
    const next = normalizeStaffPayLines(member.custom_allowances).map(line =>
      line.id === lineId ? { ...line, enabled } : line,
    )
    await patchStaffPay(member, `allowance:${lineId}`, { custom_allowances: next })
  }

  async function handleToggleCustomDeduction(member: StaffMember, lineId: string, enabled: boolean) {
    const next = normalizeStaffPayLines(member.custom_deductions).map(line =>
      line.id === lineId ? { ...line, enabled } : line,
    )
    await patchStaffPay(member, `deduction:${lineId}`, { custom_deductions: next })
  }

  async function handleDeleteSalarySlip(slip: { id: string; month?: string; staffName?: string }) {
    if (!slip?.id) return
    const monthText = slip.month
      ? new Date(slip.month + "-01").toLocaleDateString("en-US", { month: "long", year: "numeric" })
      : "this month"
    if (!confirm(`Delete salary history for ${slip.staffName || "this staff"} — ${monthText}? This cannot be undone.`)) {
      return
    }
    setDeletingSlipId(slip.id)
    try {
      const res = await fetch(`/api/hrm/salary-slips?id=${encodeURIComponent(slip.id)}`, {
        method: "DELETE",
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error((err as { error?: string }).error || "Failed to delete")
      }
      setSalarySlips(prev => prev.filter((s: any) => s.id !== slip.id))
      setAllSalarySlips(prev => prev.filter((s: any) => s.id !== slip.id))
      try {
        const local = JSON.parse(localStorage.getItem("salary_slips") || "[]") as any[]
        localStorage.setItem(
          "salary_slips",
          JSON.stringify(local.filter(s => s.id !== slip.id)),
        )
      } catch {
        // ignore localStorage errors
      }
      await refreshAdvanceSummary()
    } catch (error) {
      console.error("Error deleting salary slip:", error)
      alert(error instanceof Error ? error.message : "Failed to delete salary history")
    } finally {
      setDeletingSlipId(null)
    }
  }

  async function handleDelete(id: string) {
    try {
      await fetch(`/api/hrm/staff?id=${id}`, { method: 'DELETE' })
      const updated = staff.filter(s => s.id !== id)
      setStaff(updated)
      deleteDocuments(id) // Clean up IndexedDB (docs + photo)
      if (viewMember?.id === id) setViewMember(null)
    } catch (error) {
      console.error('Failed to delete staff:', error)
    }
  }

  const activeCount = staff.filter(s => s.status === "active").length

  function exportStaffExcel() {
    if (!staff.length) return
    setExportingStaff(true)
    try {
      downloadStaffExcel(staff, user?.name)
    } finally {
      setExportingStaff(false)
    }
  }

  // Points management
  function getWarningMessage(level: 0 | 1 | 2 | 3, points: number): string {
    const messages = {
      0: '',
      1: `First Warning: Your performance points have decreased to ${points}. Please improve your work performance to avoid further disciplinary action.`,
      2: `Second Warning: Your points are now at ${points}. This is a serious concern. Immediate improvement is required.`,
      3: `Final Warning: Your points have reached a critical level (${points}). HR will contact you for a formal review.`
    }
    return messages[level]
  }

  function checkWarningLevel(points: number): 0 | 1 | 2 | 3 {
    if (points <= 20) return 3
    if (points <= 50) return 2
    if (points <= 70) return 1
    return 0
  }

  async function updatePoints(memberId: string, delta: number) {
    const member = staff.find(s => s.id === memberId)
    if (!member) return

    const newPoints = Math.max(0, Math.min(100, (member.points || 100) + delta))
    const oldWarningLevel = checkWarningLevel(member.points || 100)
    const newWarningLevel = checkWarningLevel(newPoints)

    // Generate warning if level changed (only for levels 1-3)
    let newWarnings = [...(member.warnings || [])]
    if (newWarningLevel > oldWarningLevel && newWarningLevel > 0) {
      const warning: StaffWarning = {
        level: newWarningLevel,
        message: getWarningMessage(newWarningLevel, newPoints),
        date: new Date().toISOString(),
        pointsAtWarning: newPoints
      }
      newWarnings.push(warning)
    }

    const updatedMember = { ...member, points: newPoints, warnings: newWarnings }

    try {
      const res = await fetch('/api/hrm/staff', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: memberId,
          points: newPoints,
          warnings: newWarnings
        })
      })
      if (res.ok) {
        setStaff(prev => prev.map(s => s.id === memberId ? updatedMember : s))
        if (viewMember?.id === memberId) {
          setViewMember(updatedMember)
        }
      }
    } catch (error) {
      console.error('Failed to update points:', error)
    }
  }

  function shouldResetPoints(lastReset?: string): boolean {
    if (!lastReset) return true
    const last = new Date(lastReset)
    const now = new Date()
    // Check if we're in a new month
    return last.getMonth() !== now.getMonth() || last.getFullYear() !== now.getFullYear()
  }

  async function resetMonthlyPoints() {
    const updates = staff.filter(s => shouldResetPoints(s.last_reset))
    if (updates.length === 0) return

    const now = new Date().toISOString()
    const updatedStaff = [...staff]

    for (const member of updates) {
      try {
        const res = await fetch('/api/hrm/staff', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: member.id,
            points: 100,
            warnings: [], // Clear warnings on reset
            lastReset: now
          })
        })
        if (res.ok) {
          // Update local state instead of reloading
          const idx = updatedStaff.findIndex(s => s.id === member.id)
          if (idx !== -1) {
            updatedStaff[idx] = { ...updatedStaff[idx], points: 100, warnings: [], last_reset: now }
          }
        }
      } catch (error) {
        console.error(`Failed to reset points for ${member.name}:`, error)
      }
    }
    setStaff(updatedStaff)
  }

  // Check for monthly reset on load (disabled for now)
  // useEffect(() => {
  //   if (staff.length === 0) return
  //   const hasExpired = staff.some(s => shouldResetPoints(s.last_reset))
  //   if (hasExpired) {
  //     resetMonthlyPoints()
  //   }
  // }, [staff])

  function PointsBar({ points }: { points: number }) {
    return (
      <span className="text-xs tabular-nums text-[hsl(var(--foreground))]">
        {points}/100
      </span>
    )
  }

  function downloadIdCard(member: StaffMember) {
    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    canvas.width = 638
    canvas.height = 1012
    const inset = 18
    const stroke = 3

    const wrapName = (text: string, maxWidth: number) => {
      const words = text.trim().split(/\s+/).filter(Boolean)
      const lines: string[] = []
      let current = ""
      for (const word of words) {
        const next = current ? `${current} ${word}` : word
        if (ctx.measureText(next).width > maxWidth && current) {
          lines.push(current)
          current = word
        } else {
          current = next
        }
      }
      if (current) lines.push(current)
      return lines.length ? lines : [text]
    }

    const drawCard = (logo: HTMLImageElement | null) => {
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.strokeStyle = "#111111"
      ctx.lineWidth = stroke
      ctx.strokeRect(inset, inset, canvas.width - inset * 2, canvas.height - inset * 2)

      const logoSize = 220
      const logoX = (canvas.width - logoSize) / 2
      const logoY = 240
      if (logo && logo.naturalWidth > 0) {
        ctx.drawImage(logo, logoX, logoY, logoSize, logoSize)
      }

      ctx.fillStyle = "#111111"
      ctx.font = "600 34px Arial"
      ctx.textAlign = "center"
      ctx.textBaseline = "top"
      const lines = wrapName(member.name || "Employee", canvas.width - 100)
      let y = logoY + logoSize + 64
      for (const line of lines) {
        ctx.fillText(line, canvas.width / 2, y)
        y += 44
      }

      const link = document.createElement("a")
      link.download = `${member.name.replace(/\s+/g, "_")}_ID_Card.png`
      link.href = canvas.toDataURL("image/png")
      link.click()
    }

    const logoImg = new Image()
    logoImg.crossOrigin = "anonymous"
    logoImg.onload = () => drawCard(logoImg)
    logoImg.onerror = () => drawCard(null)
    logoImg.src = "/logo.png"
  }

  const slipFigures = showSalarySlip && viewMember ? resolveSalarySlipFigures(viewMember) : null

  const pillBtn =
    "h-8 px-3 rounded-full text-[12px] font-semibold cursor-pointer inline-flex items-center gap-1.5 bg-[#f5f5f7] dark:bg-white/10 text-[#1d1d1f] dark:text-[hsl(var(--foreground))] hover:bg-[#e8e8ed] dark:hover:bg-white/15 border-0"

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold tracking-tight text-[#86868b]">HRM</p>
          <h2 className="text-[28px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))] leading-tight">
            Staff
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {staff.length > 0 && (
            <>
              <button type="button" className={pillBtn} onClick={() => openMakeSalaries(payrollMonth)}>
                Make Salaries
              </button>
              <button type="button" className={pillBtn} onClick={() => setShowPayrollHistory(true)}>
                History
              </button>
              <CrmExcelExportButton
                onExport={exportStaffExcel}
                exporting={exportingStaff}
                label="Export"
                className="h-8 px-3 text-[12px] rounded-full gap-1.5"
              />
            </>
          )}
          <button
            type="button"
            className="h-8 px-3.5 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#0066d6] cursor-pointer"
            onClick={() => setShowForm(true)}
          >
            <Plus className="h-3.5 w-3.5" /> New Staff
          </button>
        </div>
      </div>

      {staff.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-3.5 py-2.5 text-[12px]">
          <span className="text-[#86868b]">Total <span className="tabular-nums font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{staff.length}</span></span>
          <span className="text-[#86868b]">Active <span className="tabular-nums font-semibold text-[#34c759]">{activeCount}</span></span>
          <span className="text-[#86868b]">Inactive <span className="tabular-nums font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{staff.length - activeCount}</span></span>
          <span className="text-[#86868b]">
            Payroll · {monthLabel(payrollMonth)}{" "}
            <span className="tabular-nums font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">
              {monthPaidSlips[0]?.currency || activeStaff[0]?.currency || "PKR"} {monthPaidTotal.toLocaleString()}
            </span>
          </span>
          <span className="text-[#86868b]">
            <button
              type="button"
              onClick={() => setFilterPay(filterPay === "paid" ? "All" : "paid")}
              className="hover:text-[#007aff] cursor-pointer"
            >
              Paid {monthPaidCount}
            </button>
            {" · "}
            <button
              type="button"
              onClick={() => setFilterPay(filterPay === "unpaid" ? "All" : "unpaid")}
              className="hover:text-[#007aff] cursor-pointer"
            >
              Unpaid {monthUnpaidCount}
            </button>
            {activeStaff.length > 0 ? ` · of ${activeStaff.length} active` : ""}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <input
              type="month"
              value={payrollMonth}
              onChange={(e) => {
                setPayrollMonth(e.target.value)
                setFilterPay("All")
              }}
              className="h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[12px] text-[#1d1d1f] focus:outline-none"
            />
            <button
              type="button"
              className={`${pillBtn} ${filterOpen ? "bg-[#e8e8ed]" : ""}`}
              onClick={() => setFilterOpen((o) => !o)}
            >
              Filter
              <ChevronDown className={`h-3 w-3 transition-transform ${filterOpen ? "rotate-180" : ""}`} />
            </button>
          </div>
        </div>
      )}

      {staff.length > 0 && filterOpen && (
        <div className="flex flex-wrap gap-2 items-center rounded-[16px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))] px-2.5 py-2">
          <div className="relative flex-1 min-w-[180px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868b]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search name, role, email..."
              className="w-full h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 pl-9 pr-3 text-[12px] text-[#1d1d1f] placeholder:text-[#86868b] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
            />
          </div>
          <select
            value={filterDept}
            onChange={e => setFilterDept(e.target.value)}
            className="h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none"
          >
            <option value="All">All departments</option>
            {DEPARTMENTS.map(d => <option key={d}>{d}</option>)}
          </select>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none"
          >
            <option value="All">All status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <select
            value={filterPay}
            onChange={e => setFilterPay(e.target.value as "All" | "paid" | "unpaid")}
            className="h-8 rounded-full bg-[#f5f5f7] dark:bg-white/5 border-0 px-3 text-[12px] focus:outline-none"
            title={`Pay status for ${monthLabel(payrollMonth)}`}
          >
            <option value="All">All pay ({monthLabel(payrollMonth)})</option>
            <option value="paid">Paid ({monthPaidCount})</option>
            <option value="unpaid">Unpaid ({monthUnpaidCount})</option>
          </select>
          {(search || filterDept !== "All" || filterStatus !== "All" || filterPay !== "All") && (
            <button
              type="button"
              onClick={() => { setSearch(""); setFilterDept("All"); setFilterStatus("All"); setFilterPay("All") }}
              className="h-8 px-3 text-[12px] rounded-full text-[#86868b] hover:bg-[#f5f5f7] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-[13px] text-[#86868b]">Loading...</div>
      ) : staff.length === 0 ? (
        <div className="text-center py-16 rounded-[18px] border border-black/[0.06] bg-white dark:bg-[hsl(var(--card))]">
          <p className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">No staff yet</p>
          <button
            type="button"
            className="h-8 mt-3 px-3.5 rounded-full bg-[#007aff] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#0066d6] cursor-pointer"
            onClick={() => setShowForm(true)}
          >
            <Plus className="h-3.5 w-3.5" /> New Staff
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-10 text-[12px] text-[#86868b] rounded-[16px] border border-black/[0.06] bg-white">
          No staff match your filters.
        </div>
      ) : (
        <div className="rounded-[18px] border border-black/[0.06] overflow-hidden bg-white dark:bg-[hsl(var(--card))]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-[12px]">
              <thead>
                <tr className="bg-[#fafafa] dark:bg-white/5 border-b border-black/[0.05]">
                  <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Staff</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Department</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Status</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Pay</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Points</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Contact</th>
                  <th className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Salary</th>
                  <th className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-[#86868b]">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(s => (
                  <tr
                    key={s.id}
                    onClick={() => setViewMember(s)}
                    className="border-b border-black/[0.04] last:border-0 hover:bg-[#f5f5f7] dark:hover:bg-white/5 cursor-pointer"
                  >
                    <td className="px-3 py-2.5">
                      <p className="font-semibold truncate text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{s.name}</p>
                      <p className="text-[11px] text-[#86868b] truncate">{s.role}</p>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{s.department}</td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex h-5 px-2 rounded-full text-[10px] font-semibold capitalize ${
                        s.status === "active" ? "bg-[#34c759]/15 text-[#248a3d]" : "bg-black/[0.06] text-[#6e6e73]"
                      }`}>
                        {s.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex h-5 px-2 rounded-full text-[10px] font-semibold ${
                        monthPaidStaffIds.has(s.id) ? "bg-[#34c759]/15 text-[#248a3d]" : "bg-[#ff9f0a]/15 text-[#c77d0a]"
                      }`}>
                        {monthPaidStaffIds.has(s.id) ? "Paid" : "Unpaid"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <PointsBar points={s.points || 100} />
                    </td>
                    <td className="px-3 py-2.5 min-w-[140px]">
                      <p className="truncate max-w-[180px] text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{s.email || "—"}</p>
                      <p className="text-[11px] text-[#86868b] truncate">{s.phone || "—"}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                      {s.salary > 0 ? (
                        <>
                          <p className="font-semibold text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">{s.currency} {s.salary.toLocaleString()}</p>
                          {(advanceByStaff[s.id] || 0) > 0 && (
                            <p className="text-[10px] text-[#86868b]">
                              Adv. {(advanceByStaff[s.id] || 0).toLocaleString()}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-[#86868b]">—</p>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center justify-end gap-0.5">
                        <button
                          type="button"
                          title="View"
                          className="h-7 w-7 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] hover:text-[#1d1d1f] cursor-pointer"
                          onClick={e => { e.stopPropagation(); setViewMember(s) }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          className="h-7 w-7 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-[#ff3b30]/10 hover:text-[#ff3b30] cursor-pointer"
                          onClick={e => { e.stopPropagation(); handleDelete(s.id) }}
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
        <StaffEditModal
          editing={Boolean(editingMember)}
          saving={saving}
          departments={DEPARTMENTS}
          employmentTypes={EMPLOYMENT_TYPES}
          currencies={CURRENCIES}
          name={name}
          setName={setName}
          role={role}
          setRole={setRole}
          department={department}
          setDepartment={setDepartment}
          email={email}
          setEmail={setEmail}
          phone={phone}
          setPhone={setPhone}
          address={address}
          setAddress={setAddress}
          salary={salary}
          setSalary={setSalary}
          basicSalary={basicSalary}
          setBasicSalary={setBasicSalary}
          employmentType={employmentType}
          setEmploymentType={setEmploymentType}
          medicalAllowance={medicalAllowance}
          setMedicalAllowance={setMedicalAllowance}
          medicalEnabled={medicalEnabled}
          setMedicalEnabled={setMedicalEnabled}
          taxAmount={taxAmount}
          setTaxAmount={setTaxAmount}
          taxEnabled={taxEnabled}
          setTaxEnabled={setTaxEnabled}
          eobiAmount={eobiAmount}
          setEobiAmount={setEobiAmount}
          eobiEnabled={eobiEnabled}
          setEobiEnabled={setEobiEnabled}
          customAllowances={customAllowances}
          setCustomAllowances={setCustomAllowances}
          customDeductions={customDeductions}
          setCustomDeductions={setCustomDeductions}
          currency={currency}
          setCurrency={setCurrency}
          joinDate={joinDate}
          setJoinDate={setJoinDate}
          status={status}
          setStatus={setStatus}
          notes={notes}
          setNotes={setNotes}
          bankName={bankName}
          setBankName={setBankName}
          bankAccountNumber={bankAccountNumber}
          setBankAccountNumber={setBankAccountNumber}
          bankAccountTitle={bankAccountTitle}
          setBankAccountTitle={setBankAccountTitle}
          photoPreview={photoPreview}
          fileRef={fileRef}
          onFileChange={handleFileChange}
          documents={documents}
          newDocName={newDocName}
          setNewDocName={setNewDocName}
          docFileRef={docFileRef}
          onDocFileChange={handleDocFileChange}
          onPendingUpload={handlePendingUpload}
          updateDocName={updateDocName}
          removeDoc={removeDoc}
          existingDocuments={editingMember?.documents || []}
          onRemoveExistingDoc={(i) => {
            if (!editingMember) return
            const updated = editingMember.documents.filter((_, idx) => idx !== i)
            setEditingMember({ ...editingMember, documents: updated })
          }}
          onAddAllowance={() => setCustomAllowances(prev => [...prev, newPayLine("Allowance")])}
          onAddDeduction={() => setCustomDeductions(prev => [...prev, newPayLine("Deduction")])}
          onSubmit={handleSubmit}
          onClose={resetForm}
        />
      )}

      {viewMember && (
        <StaffEmployeeDetail
          member={viewMember}
          isAdmin={isErpAdmin(user?.role)}
          actorName={user?.name ?? "Admin"}
          outstandingAdvance={advanceByStaff[viewMember.id] || 0}
          salarySlips={salarySlips}
          togglingKey={togglingPayKey}
          onClose={() => setViewMember(null)}
          onEdit={() => openEditForm(viewMember)}
          onDownloadIdCard={() => downloadIdCard(viewMember)}
          onOpenAdvance={() => setShowAdvanceModal(true)}
          onGenerateSlip={openSalarySlipModal}
          onOpenHistory={() => {
            fetchSalarySlips(viewMember.name)
            setShowSalaryHistory(true)
          }}
          onOpenPhoto={() => viewMember.photo_url && setLightboxPhoto(viewMember.photo_url)}
          onToggleMedical={(enabled) => handleToggleStaffMedical(viewMember, enabled)}
          onToggleTax={(enabled) => handleToggleStaffTax(viewMember, enabled)}
          onToggleEobi={(enabled) => handleToggleStaffEobi(viewMember, enabled)}
          onToggleCustomAllowance={(id, enabled) => handleToggleCustomAllowance(viewMember, id, enabled)}
          onToggleCustomDeduction={(id, enabled) => handleToggleCustomDeduction(viewMember, id, enabled)}
          onUpdatePoints={(delta) => updatePoints(viewMember.id, delta)}
          onResetPoints={() => setShowResetConfirm(true)}
          PointsBar={PointsBar}
          monthLabel={monthLabel}
        />
      )}

      {/* Photo Lightbox */}
      {lightboxPhoto && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-sm p-4" onClick={() => setLightboxPhoto(null)}>
          <div className="relative max-w-4xl max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <img src={lightboxPhoto} alt="Employee photo" className="max-w-full max-h-[90vh] object-contain rounded-lg" />
            <Button 
              variant="ghost" 
              size="icon" 
              className="absolute top-4 right-4 h-10 w-10 bg-white/10 hover:bg-white/20 text-white"
              onClick={() => setLightboxPhoto(null)}
            >
              <X className="h-6 w-6" />
            </Button>
          </div>
        </div>
      )}

      {/* Reset Confirmation Modal */}
      {showResetConfirm && viewMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowResetConfirm(false)}>
          <div className="w-full max-w-md rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="h-12 w-12 rounded-full bg-blue-100 flex items-center justify-center">
                  <svg className="h-6 w-6 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.732-.833-2.502 0L4.314 16.5c-.77.833.192 2.5 1.732 2.5z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-[hsl(var(--foreground))]">Reset Performance Points</h3>
                  <p className="text-sm text-[hsl(var(--muted-foreground))]">This action cannot be undone</p>
                </div>
              </div>
              
              <div className="space-y-2">
                <p className="text-sm text-[hsl(var(--foreground))]">
                  Are you sure you want to reset <span className="font-semibold">{viewMember.name}</span>'s performance points to 100 and clear all warnings?
                </p>
                <div className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/10 p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[hsl(var(--muted-foreground))]">Current Points:</span>
                    <span className="font-semibold text-[hsl(var(--foreground))]">{viewMember.points || 100}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[hsl(var(--muted-foreground))]">Current Warnings:</span>
                    <span className="font-semibold text-[hsl(var(--foreground))]">{viewMember.warnings?.length || 0}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm pt-2 border-t border-[hsl(var(--border))]">
                    <span className="text-[hsl(var(--muted-foreground))]">After Reset:</span>
                    <span className="font-semibold text-green-600">100 Points, 0 Warnings</span>
                  </div>
                </div>
              </div>
              
              <div className="flex gap-3 pt-2">
                <Button variant="outline" className="flex-1" onClick={() => setShowResetConfirm(false)}>
                  Cancel
                </Button>
                <Button 
                  className="flex-1 bg-blue-500 hover:bg-blue-600 text-white"
                  onClick={async () => {
                    const updatedMember = { ...viewMember, points: 100, warnings: [], lastReset: new Date().toISOString() }
                    const resetData = {
                      id: viewMember.id,
                      points: 100,
                      warnings: [],
                      lastReset: new Date().toISOString()
                    }
                    
                    console.log('Resetting performance points with data:', resetData)
                    
                    // Update in database
                    fetch('/api/hrm/staff', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(resetData)
                    }).then(async res => {
                      console.log('API response status:', res.status)
                      const responseText = await res.text()
                      console.log('API response text:', responseText)
                      
                      if (res.ok) {
                        try {
                          const updatedStaff = JSON.parse(responseText)
                          console.log('Successfully updated staff:', updatedStaff)
                          // Update local state
                          setStaff(prev => prev.map(s => s.id === viewMember.id ? updatedMember : s))
                          setViewMember(updatedMember)
                        } catch (parseError) {
                          console.error('Error parsing response:', parseError)
                          // Update local state anyway
                          setStaff(prev => prev.map(s => s.id === viewMember.id ? updatedMember : s))
                          setViewMember(updatedMember)
                        }
                        // Show success modal
                        setShowResetConfirm(false)
                        setShowResetSuccess(true)
                      } else {
                        console.error('API error response:', responseText)
                        alert(`Failed to reset performance points: ${responseText}`)
                      }
                    }).catch(error => {
                      console.error('Error resetting points:', error)
                      alert(`Failed to reset performance points: ${error.message}`)
                    })
                  }}
                >
                  Reset Performance
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reset Success Modal */}
      {showResetSuccess && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowResetSuccess(false)}>
          <div className="w-full max-w-md rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] overflow-hidden flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="h-12 w-12 rounded-full bg-green-100 flex items-center justify-center">
                  <svg className="h-6 w-6 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-[hsl(var(--foreground))]">Performance Points Reset Successfully!</h3>
                  <p className="text-sm text-[hsl(var(--muted-foreground))]">Staff member's performance has been restored</p>
                </div>
              </div>
              
              <div className="rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/10 p-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[hsl(var(--muted-foreground))]">New Points:</span>
                  <span className="font-semibold text-green-600">100</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[hsl(var(--muted-foreground))]">Warnings Cleared:</span>
                  <span className="font-semibold text-green-600">0</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-[hsl(var(--muted-foreground))]">Reset Date:</span>
                  <span className="font-semibold text-[hsl(var(--foreground))]">{new Date().toLocaleDateString()}</span>
                </div>
              </div>
              
              <div className="flex gap-3 pt-2">
                <Button 
                  className="flex-1 bg-green-500 hover:bg-green-600 text-white"
                  onClick={() => setShowResetSuccess(false)}
                >
                  Done
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSalarySlipSuccess && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-3" onClick={() => setShowSalarySlipSuccess(false)}>
          <div className="w-full max-w-md rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] shadow-[0_20px_60px_rgba(0,0,0,0.18)]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/[0.06]">
              <div>
                <p className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Salary slip generated</p>
                <p className="text-[12px] text-[#86868b]">PDF downloaded and saved</p>
              </div>
              <button type="button" className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={() => setShowSalarySlipSuccess(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-2 text-[13px]">
              <div className="flex justify-between"><span className="text-[#86868b]">Status</span><span>Completed</span></div>
              <div className="flex justify-between"><span className="text-[#86868b]">Format</span><span>PDF</span></div>
              <div className="flex justify-between"><span className="text-[#86868b]">Saved</span><span>Yes</span></div>
              <div className="pt-2">
                <button type="button" className="h-9 rounded-full bg-[#007aff] text-white text-[13px] font-semibold w-full hover:bg-[#0066d6] cursor-pointer" onClick={() => setShowSalarySlipSuccess(false)}>
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSalaryHistory && viewMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-3" onClick={() => setShowSalaryHistory(false)}>
          <div className="w-full max-w-3xl rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] overflow-hidden flex flex-col max-h-[92vh] shadow-[0_20px_60px_rgba(0,0,0,0.18)]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/[0.06] shrink-0">
              <div>
                <p className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Salary Slip History</p>
                <p className="text-[12px] text-[#86868b]">{viewMember.name} · {viewMember.role}</p>
              </div>
              <button type="button" className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={() => setShowSalaryHistory(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto p-4 bg-[#f5f5f7]/50">
              {uniqueStaffSalarySlips.length === 0 ? (
                <p className="text-[13px] text-[#86868b] py-8 text-center">No salary slips for {viewMember.name}.</p>
              ) : (
                <div className="rounded-[16px] border border-black/[0.06] bg-white overflow-hidden">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="text-left text-[10px] uppercase tracking-wider text-[#86868b] bg-[#fafafa] border-b border-black/[0.05]">
                      <th className="px-3 py-2 font-semibold">Month</th>
                      <th className="px-3 py-2 font-semibold">Generated</th>
                      <th className="px-3 py-2 font-semibold text-right">Base</th>
                      <th className="px-3 py-2 font-semibold text-right">Net</th>
                      <th className="px-3 py-2 font-semibold" />
                    </tr>
                  </thead>
                  <tbody>
                    {uniqueStaffSalarySlips.map((slip: any) => (
                      <tr key={slip.id} className="border-b border-black/[0.04] last:border-0">
                        <td className="px-3 py-2.5 font-medium text-[#1d1d1f]">
                          {new Date(slip.month + "-01").toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                        </td>
                        <td className="px-3 py-2.5 text-[#86868b]">
                          {new Date(slip.generatedDate).toLocaleDateString()}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{slip.currency} {Number(slip.baseSalary || 0).toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{slip.currency} {Number(slip.netSalary || 0).toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            className="text-[11px] font-semibold text-[#007aff] cursor-pointer mr-2"
                            onClick={() => generateSalarySlipPDF(slip, viewMember.name)}
                          >
                            Download
                          </button>
                          <button
                            type="button"
                            className="text-[11px] font-semibold text-[#ff3b30] cursor-pointer disabled:opacity-50"
                            disabled={deletingSlipId === slip.id}
                            onClick={() => handleDeleteSalarySlip(slip)}
                          >
                            {deletingSlipId === slip.id ? "Deleting…" : "Delete"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showSalarySlip && viewMember && slipFigures && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-3" onClick={resetSalarySlipModal}>
          <div className="w-full max-w-2xl rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] overflow-hidden flex flex-col max-h-[92vh] shadow-[0_20px_60px_rgba(0,0,0,0.18)]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/[0.06] shrink-0">
              <div>
                <p className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Generate Salary Slip</p>
                <p className="text-[12px] text-[#86868b]">{viewMember.name} · {viewMember.role}</p>
              </div>
              <button type="button" className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={resetSalarySlipModal}>
                <X className="h-4 w-4" />
              </button>
            </div>
            
            <div className="overflow-y-auto p-4 space-y-3 bg-[#f5f5f7]/50">
              <div className="rounded-[16px] border border-black/[0.06] bg-white p-4">
                <label className="text-[12px] font-medium text-[#86868b] mb-1.5 block">Select Month</label>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => handleSalaryMonthChange(e.target.value)}
                  className="w-full h-9 rounded-[12px] bg-[#f5f5f7] border-0 px-3 text-[13px] focus:outline-none focus:ring-2 focus:ring-[#007aff]/30"
                />
              </div>

              <div className="rounded-[16px] border border-black/[0.06] bg-white p-4 space-y-2">
                <p className="text-[13px] font-semibold text-[#1d1d1f]">Pay Period</p>
                <div className="inline-flex w-full rounded-full bg-[#e8e8ed] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPayPeriodMode("full_month")}
                    className={`flex-1 h-8 text-[12px] font-semibold rounded-full cursor-pointer ${
                      payPeriodMode === "full_month"
                        ? "bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                        : "text-[#6e6e73]"
                    }`}
                  >
                    Full month
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPayPeriodMode("custom_range")
                      setPeriodFrom(periodStartForMember(viewMember, selectedMonth))
                      setPeriodTo(monthDateBounds(selectedMonth).to)
                    }}
                    className={`flex-1 h-8 text-[12px] font-semibold rounded-full cursor-pointer ${
                      payPeriodMode === "custom_range"
                        ? "bg-white text-[#1d1d1f] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                        : "text-[#6e6e73]"
                    }`}
                  >
                    Custom date range
                  </button>
                </div>
                {payPeriodMode === "custom_range" && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-[12px] font-medium text-[#86868b] mb-1 block">From</label>
                      <input
                        type="date"
                        value={periodFrom}
                        onChange={(e) => setPeriodFrom(e.target.value)}
                        className="w-full h-9 rounded-[12px] bg-[#f5f5f7] border-0 px-3 text-[13px] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[12px] font-medium text-[#86868b] mb-1 block">To</label>
                      <input
                        type="date"
                        value={periodTo}
                        onChange={(e) => setPeriodTo(e.target.value)}
                        className="w-full h-9 rounded-[12px] bg-[#f5f5f7] border-0 px-3 text-[13px] focus:outline-none"
                      />
                    </div>
                    {slipFigures.proRate && slipFigures.proRate.daysWorked > 0 && (
                      <p className="col-span-2 text-xs text-[hsl(var(--muted-foreground))]">
                        Pro-rated: {slipFigures.proRate.description} — {viewMember.currency} {slipFigures.effectiveBase.toLocaleString()}
                      </p>
                    )}
                    {viewMember.join_date && periodFrom === viewMember.join_date.slice(0, 10) && (
                      <p className="col-span-2 text-[11px] text-[hsl(var(--muted-foreground))]">
                        Start date set from join date ({new Date(viewMember.join_date).toLocaleDateString()}).
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-[16px] border border-black/[0.06] bg-white p-4">
                <p className="text-[13px] font-semibold text-[#1d1d1f] mb-2">Base Salary</p>
                <div className="space-y-1.5 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#86868b]">Contract monthly salary</span>
                    <span className="tabular-nums">{viewMember.currency} {viewMember.salary.toLocaleString()}</span>
                  </div>
                  {payPeriodMode === "custom_range" && (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">Payable for selected period</span>
                      <span className="tabular-nums font-medium">{viewMember.currency} {slipFigures.effectiveBase.toLocaleString()}</span>
                    </div>
                  )}
                  {payPeriodMode === "full_month" && (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">Full month payable</span>
                      <span className="tabular-nums font-medium">{viewMember.currency} {slipFigures.effectiveBase.toLocaleString()}</span>
                    </div>
                  )}
                  {effectiveStaffMedicalAmount({
                    medicalAllowance: viewMember.medical_allowance,
                    medicalEnabled: viewMember.medical_enabled,
                  }) > 0 ? (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">Medical (applied)</span>
                      <span className="tabular-nums">
                        + {viewMember.currency}{" "}
                        {effectiveStaffMedicalAmount({
                          medicalAllowance: viewMember.medical_allowance,
                          medicalEnabled: viewMember.medical_enabled,
                        }).toLocaleString()}
                      </span>
                    </div>
                  ) : null}
                  {effectiveStaffTaxAmount({
                    taxAmount: viewMember.tax_amount,
                    taxEnabled: viewMember.tax_enabled,
                  }) > 0 ? (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">Tax (applied)</span>
                      <span className="tabular-nums">
                        − {viewMember.currency}{" "}
                        {effectiveStaffTaxAmount({
                          taxAmount: viewMember.tax_amount,
                          taxEnabled: viewMember.tax_enabled,
                        }).toLocaleString()}
                      </span>
                    </div>
                  ) : (Number(viewMember.tax_amount) || 0) > 0 ? (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">Tax</span>
                      <span className="text-[#86868b]">
                        Off ({viewMember.currency} {Number(viewMember.tax_amount).toLocaleString()} not deducted)
                      </span>
                    </div>
                  ) : null}
                  {effectiveStaffEobiAmount({
                    eobiAmount: viewMember.eobi_amount,
                    eobiEnabled: viewMember.eobi_enabled,
                  }) > 0 ? (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">EOBI (applied)</span>
                      <span className="tabular-nums">
                        − {viewMember.currency}{" "}
                        {effectiveStaffEobiAmount({
                          eobiAmount: viewMember.eobi_amount,
                          eobiEnabled: viewMember.eobi_enabled,
                        }).toLocaleString()}
                      </span>
                    </div>
                  ) : (Number(viewMember.eobi_amount) || 0) > 0 ? (
                    <div className="flex items-center justify-between pt-1.5 border-t border-black/[0.05]">
                      <span className="text-[#86868b]">EOBI</span>
                      <span className="text-[#86868b]">
                        Off ({viewMember.currency} {Number(viewMember.eobi_amount).toLocaleString()} not deducted)
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              {slipFigures.outstandingAdvance > 0 && (
                <label className="flex items-start gap-2 rounded-[16px] border border-black/[0.06] bg-white p-4 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deductAdvance}
                      onChange={(e) => setDeductAdvance(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div>
                      <p className="text-xs font-medium">Deduct outstanding salary advance</p>
                      <p className="text-[11px] text-[#86868b] mt-0.5">
                        {viewMember.currency} {slipFigures.outstandingAdvance.toLocaleString()} will be recovered from this salary.
                      </p>
                    </div>
                </label>
              )}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[13px] font-semibold text-[#1d1d1f]">Adjustments</p>
                  <span className="text-[11px] text-[#86868b]">Bonuses or deductions</span>
                </div>
                <div className="rounded-[16px] border border-black/[0.06] bg-white p-3 space-y-2">
                  <div className="grid grid-cols-3 gap-1.5">
                    <select
                      value={newAdjustment.type}
                      onChange={(e) => setNewAdjustment(prev => ({ ...prev, type: e.target.value as 'add' | 'deduct' }))}
                      className="h-9 rounded-[12px] bg-[#f5f5f7] border-0 px-3 text-[12px] focus:outline-none"
                    >
                      <option value="add">+ Add</option>
                      <option value="deduct">- Deduct</option>
                    </select>
                    <input
                      type="number"
                      placeholder="Amount"
                      value={newAdjustment.amount}
                      onChange={(e) => setNewAdjustment(prev => ({ ...prev, amount: e.target.value }))}
                      className="h-9 rounded-[12px] bg-[#f5f5f7] border-0 px-3 text-[12px] focus:outline-none"
                    />
                    <input
                      type="text"
                      placeholder="Label (e.g., Overtime)"
                      value={newAdjustment.label}
                      onChange={(e) => setNewAdjustment(prev => ({ ...prev, label: e.target.value }))}
                      className="h-9 rounded-[12px] bg-[#f5f5f7] border-0 px-3 text-[12px] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    className="h-8 rounded-full bg-[#f5f5f7] text-[12px] font-semibold w-full hover:bg-[#e8e8ed] disabled:opacity-40 cursor-pointer"
                    onClick={() => {
                      if (newAdjustment.amount && newAdjustment.label) {
                        setSalaryAdjustments(prev => [...prev, {
                          id: Date.now().toString(),
                          type: newAdjustment.type,
                          amount: newAdjustment.amount,
                          label: newAdjustment.label
                        }])
                        setNewAdjustment({ type: 'add', amount: '', label: '' })
                      }
                    }}
                    disabled={!newAdjustment.amount || !newAdjustment.label}
                  >
                    Add Adjustment
                  </button>
                </div>
                {salaryAdjustments.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {salaryAdjustments.map(adj => (
                      <div key={adj.id} className="flex items-center justify-between rounded-[12px] bg-white border border-black/[0.06] px-2.5 py-1.5 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums">
                            {adj.type === 'add' ? '+' : '-'} {viewMember.currency} {parseFloat(adj.amount).toLocaleString()}
                          </span>
                          <span className="text-[#86868b]">{adj.label}</span>
                        </div>
                        <button
                          type="button"
                          className="text-[#86868b] cursor-pointer"
                          onClick={() => setSalaryAdjustments(prev => prev.filter(a => a.id !== adj.id))}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-[16px] border border-black/[0.06] bg-white p-4 space-y-1.5 text-[13px]">
                <p className="font-semibold text-[#1d1d1f]">Salary Summary</p>
                  <div className="flex items-center justify-between">
                    <span className="text-[#86868b]">
                      {payPeriodMode === "custom_range" ? "Pro-rated base salary" : "Base salary"}
                    </span>
                    <span className="tabular-nums">{viewMember.currency} {slipFigures.effectiveBase.toLocaleString()}</span>
                  </div>
                  {slipFigures.effectiveAdjustments.map(adj => (
                    <div key={adj.id} className="flex items-center justify-between">
                      <span className="text-[#86868b]">{adj.label}</span>
                      <span className="tabular-nums">
                        {adj.type === 'add' ? '+' : '-'} {viewMember.currency} {parseFloat(adj.amount).toLocaleString()}
                      </span>
                    </div>
                  ))}
                  <div className="pt-1.5 border-t border-black/[0.05] flex items-center justify-between">
                      <span className="font-semibold">Net Salary</span>
                      <span className="tabular-nums font-semibold text-[17px] tracking-tight">
                        {viewMember.currency} {slipFigures.netSalary.toLocaleString()}
                      </span>
                  </div>
              </div>

              <div className="flex gap-2 pt-1">
                <button type="button" className="h-9 px-3 rounded-full bg-[#e8e8ed] text-[13px] font-semibold flex-1 hover:bg-[#dcdce0] cursor-pointer" onClick={resetSalarySlipModal}>
                  Cancel
                </button>
                <button 
                  type="button"
                  className="h-9 px-3 rounded-full bg-[#007aff] text-white text-[13px] font-semibold flex-1 hover:bg-[#0066d6] cursor-pointer"
                  onClick={async () => {
                    if (payPeriodMode === "custom_range") {
                      if (!periodFrom || !periodTo) {
                        alert("Please select both start and end dates for the pay period.")
                        return
                      }
                      if (periodTo < periodFrom) {
                        alert("End date must be on or after the start date.")
                        return
                      }
                    }

                    const figures = resolveSalarySlipFigures(viewMember)

                    const existsForMonth = uniqueAllSalarySlips.some((slip: any) =>
                      String(slip.month || "") === selectedMonth &&
                      (
                        String(slip.staffLocalId || "") === viewMember.id ||
                        String(slip.staffName || "").trim().toLowerCase() === viewMember.name.trim().toLowerCase()
                      ) &&
                      String(slip.status || "").toLowerCase() === "finalized"
                    )
                    if (existsForMonth) {
                      alert(`Salary slip already created for ${viewMember.name} in ${monthLabel(selectedMonth)}.`)
                      return
                    }

                    const monthBounds = monthDateBounds(selectedMonth)
                    const salarySlipData = {
                      staffLocalId: viewMember.id,
                      staffName: viewMember.name,
                      staffRole: viewMember.role,
                      staffDepartment: viewMember.department,
                      month: selectedMonth,
                      periodStart: payPeriodMode === "custom_range" ? periodFrom : monthBounds.from,
                      periodEnd: payPeriodMode === "custom_range" ? periodTo : monthBounds.to,
                      baseSalary: figures.effectiveBase,
                      currency: viewMember.currency,
                      adjustments: figures.effectiveAdjustments,
                      netSalary: figures.netSalary,
                      status: "finalized",
                      generatedDate: new Date().toISOString(),
                      bankName: viewMember.bank_name || "",
                      bankAccountNumber: viewMember.bank_account_number || "",
                      bankAccountTitle: viewMember.bank_account_title || "",
                    }
                    
                    // Generate PDF salary slip
                    console.log('Generating salary slip:', salarySlipData)
                    
                    try {
                      // Import jspdf dynamically
                      const { jsPDF } = await import('jspdf')
                      const doc = new jsPDF()
                      
                      // Set up colors
                      const primaryColor = [31, 172, 166] // #1faca6
                      const darkColor = [20, 143, 139] // Darker teal
                      const textColor = [40, 40, 40]
                      const lightGray = [248, 250, 252]
                      const borderColor = [226, 232, 240]
                      
                      // Add elegant header background with gradient effect
                      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
                      doc.rect(0, 0, 210, 55, 'F')
                      
                      // Add logo (if available)
                      try {
                        const logoImg = new Image()
                        logoImg.src = '/logo.png'
                        await new Promise((resolve) => {
                          logoImg.onload = resolve
                          logoImg.onerror = resolve
                        })
                        if (logoImg.complete && logoImg.naturalHeight !== 0) {
                          doc.addImage(logoImg, 'PNG', 15, 10, 35, 35)
                        }
                      } catch (e) {
                        console.log('Logo not loaded')
                      }
                      
                      // Company Information (Left side)
                      doc.setTextColor(255, 255, 255)
                      doc.setFontSize(16)
                      doc.setFont('helvetica', 'bold')
                      doc.text('VOLTRIX BATTERIES', 55, 18)
                      
                      doc.setFontSize(7)
                      doc.setFont('helvetica', 'normal')
                      doc.text('Head Office', 55, 24)
                      doc.text('Plot # 73, Street 14, Industrial Area I-9/2, Islamabad', 55, 29)
                      doc.text('Phone: 051-8731661 | Mobile: +92 303 4927779', 55, 34)
                      doc.text('Email: sale@voltrixbatteries.com', 55, 39)
                      
                      // SALARY SLIP title (Right side)
                      doc.setFontSize(22)
                      doc.setFont('helvetica', 'bold')
                      doc.text('SALARY SLIP', 205, 30, { align: 'right' })
                      
                      doc.setFontSize(9)
                      doc.setFont('helvetica', 'normal')
                      doc.text(figures.payPeriodText, 205, 38, { align: 'right' })
                      
                      // Reset text color
                      doc.setTextColor(textColor[0], textColor[1], textColor[2])
                      
                      // Decorative line under header
                      doc.setLineWidth(0.5)
                      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
                      doc.line(15, 60, 195, 60)
                      
                      // Employee Information Section
                      doc.setFillColor(lightGray[0], lightGray[1], lightGray[2])
                      doc.roundedRect(15, 68, 180, 60, 2, 2, 'F')
                      
                      // Section header
                      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
                      doc.rect(15, 68, 180, 8, 'F')
                      doc.setTextColor(255, 255, 255)
                      doc.setFontSize(10)
                      doc.setFont('helvetica', 'bold')
                      doc.text('EMPLOYEE INFORMATION', 20, 73)
                      
                      // Employee details
                      doc.setTextColor(textColor[0], textColor[1], textColor[2])
                      doc.setFontSize(9)
                      doc.setFont('helvetica', 'bold')
                      
                      // Left column
                      doc.text('Employee Name:', 20, 83)
                      doc.text('Role:', 20, 91)
                      doc.text('Department:', 20, 99)
                      doc.text('Employee Status:', 20, 107)
                      
                      // Left column values
                      doc.setFont('helvetica', 'normal')
                      doc.text(viewMember.name, 60, 83)
                      doc.text(viewMember.role, 60, 91)
                      doc.text(viewMember.department, 60, 99)
                      doc.text('Active', 60, 107)
                      
                      // Right column
                      doc.setFont('helvetica', 'bold')
                      doc.text('Pay Period:', 120, 83)
                      doc.text('Generated On:', 120, 91)
                      doc.text('Currency:', 120, 99)
                      
                      // Right column values
                      doc.setFont('helvetica', 'normal')
                      doc.text(figures.payPeriodText, 155, 83)
                      doc.text(new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }), 155, 91)
                      doc.text(viewMember.currency, 155, 99)
                      
                      // Bank Details (if available)
                      if (viewMember.bank_name || viewMember.bank_account_number) {
                        doc.setFont('helvetica', 'bold')
                        doc.text('Bank Name:', 20, 115)
                        doc.text('Account Number:', 20, 123)
                        
                        doc.setFont('helvetica', 'normal')
                        doc.text(viewMember.bank_name || '—', 60, 115)
                        doc.text(viewMember.bank_account_number || '—', 60, 123)
                        
                        if (viewMember.bank_account_title) {
                          doc.setFont('helvetica', 'bold')
                          doc.text('Account Title:', 120, 115)
                          doc.setFont('helvetica', 'normal')
                          doc.text(viewMember.bank_account_title, 155, 115)
                        }
                      }
                      
                      // Salary Breakdown Section
                      let currentY = (viewMember.bank_name || viewMember.bank_account_number) ? 140 : 125
                      
                      // Base Salary
                      doc.setFillColor(lightGray[0], lightGray[1], lightGray[2])
                      doc.roundedRect(15, currentY, 180, 12, 2, 2, 'F')
                      
                      doc.setFontSize(11)
                      doc.setFont('helvetica', 'bold')
                      doc.setTextColor(textColor[0], textColor[1], textColor[2])
                      doc.text('BASE SALARY', 20, currentY + 8)
                      doc.setFontSize(12)
                      doc.text(`${viewMember.currency} ${figures.effectiveBase.toLocaleString()}`, 190, currentY + 8, { align: 'right' })
                      if (payPeriodMode === "custom_range" && figures.proRate) {
                        doc.setFontSize(8)
                        doc.setFont('helvetica', 'normal')
                        doc.text(`Contract: ${viewMember.currency} ${viewMember.salary.toLocaleString()} (${figures.proRate.description})`, 20, currentY + 11)
                      }
                      
                      currentY += payPeriodMode === "custom_range" && figures.proRate ? 24 : 20
                      
                      // Adjustments Section
                      if (figures.effectiveAdjustments.length > 0) {
                        // Adjustments header
                        doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
                        doc.rect(15, currentY, 180, 8, 'F')
                        doc.setTextColor(255, 255, 255)
                        doc.setFontSize(10)
                        doc.setFont('helvetica', 'bold')
                        doc.text('SALARY ADJUSTMENTS', 20, currentY + 5)
                        
                        currentY += 12
                        doc.setTextColor(textColor[0], textColor[1], textColor[2])
                        
                        figures.effectiveAdjustments.forEach((adj, index) => {
                          const amount = parseFloat(adj.amount)
                          const isAddition = adj.type === 'add'
                          
                          // Alternating row background
                          if (index % 2 === 0) {
                            doc.setFillColor(252, 252, 252)
                            doc.rect(15, currentY - 4, 180, 9, 'F')
                          }
                          
                          doc.setFontSize(9)
                          doc.setFont('helvetica', 'normal')
                          doc.text(adj.label, 20, currentY)
                          
                          // Amount with color coding
                          doc.setFont('helvetica', 'bold')
                          if (isAddition) {
                            doc.setTextColor(34, 197, 94) // Green
                            doc.text(`+ ${viewMember.currency} ${amount.toLocaleString()}`, 190, currentY, { align: 'right' })
                          } else {
                            doc.setTextColor(239, 68, 68) // Red
                            doc.text(`- ${viewMember.currency} ${amount.toLocaleString()}`, 190, currentY, { align: 'right' })
                          }
                          doc.setTextColor(textColor[0], textColor[1], textColor[2])
                          
                          currentY += 9
                        })
                        
                        currentY += 5
                      }
                      
                      // Divider line
                      doc.setLineWidth(0.5)
                      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
                      doc.line(15, currentY, 195, currentY)
                      currentY += 10
                      
                      // Net Salary Section - Highlighted Box
                      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2])
                      doc.roundedRect(15, currentY, 180, 20, 2, 2, 'F')
                      
                      doc.setTextColor(255, 255, 255)
                      doc.setFontSize(13)
                      doc.setFont('helvetica', 'bold')
                      doc.text('NET SALARY (TOTAL PAYABLE)', 20, currentY + 13)
                      doc.setFontSize(16)
                      doc.text(`${viewMember.currency} ${figures.netSalary.toLocaleString()}`, 190, currentY + 13, { align: 'right' })
                      
                      // Reset text color
                      doc.setTextColor(textColor[0], textColor[1], textColor[2])
                      
                      // Important Note Section
                      currentY += 35
                      doc.setFillColor(255, 251, 235) // Light yellow
                      doc.roundedRect(15, currentY, 180, 20, 2, 2, 'F')
                      doc.setDrawColor(251, 191, 36) // Yellow border
                      doc.setLineWidth(0.5)
                      doc.roundedRect(15, currentY, 180, 20, 2, 2, 'S')
                      
                      doc.setFontSize(8)
                      doc.setFont('helvetica', 'bold')
                      doc.setTextColor(146, 64, 14) // Brown text
                      doc.text('IMPORTANT NOTE:', 20, currentY + 7)
                      doc.setFont('helvetica', 'normal')
                      doc.text('This salary slip is computer-generated and does not require a signature.', 20, currentY + 12)
                      doc.text('Please verify all details and contact HR for any discrepancies.', 20, currentY + 16)
                      
                      // Footer section with company info
                      doc.setTextColor(textColor[0], textColor[1], textColor[2])
                      doc.setLineWidth(0.3)
                      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
                      doc.line(15, 270, 195, 270)
                      
                      doc.setFontSize(8)
                      doc.setFont('helvetica', 'italic')
                      doc.setTextColor(100, 100, 100)
                      doc.text('Voltrix Batteries - Human Resources Management System', 105, 276, { align: 'center' })
                      doc.text('Head Office: Plot # 73, Street 14, Industrial Area I-9/2, Islamabad', 105, 281, { align: 'center' })
                      doc.text('Phone: 051-8731661 | Mobile: +92 303 4927779 | Email: sale@voltrixbatteries.com', 105, 286, { align: 'center' })
                      
                      // Save and download
                      const pdfBlob = doc.output('blob')
                      const url = URL.createObjectURL(pdfBlob)
                      const a = document.createElement('a')
                      a.href = url
                      a.download = `Salary-Slip-${viewMember.name.replace(/\s+/g, '-')}-${selectedMonth}.pdf`
                      document.body.appendChild(a)
                      a.click()
                      document.body.removeChild(a)
                      URL.revokeObjectURL(url)
                      
                      // Save to system (with localStorage fallback)
                      try {
                        const response = await fetch('/api/hrm/salary-slips', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify(salarySlipData)
                        })
                        if (response.status === 409) {
                          alert(`Salary slip already created for ${viewMember.name} in ${monthLabel(selectedMonth)}.`)
                          return
                        }
                        if (!response.ok) throw new Error('Database save failed')

                        if (deductAdvance && figures.outstandingAdvance > 0) {
                          await recoverSalaryAdvances({
                            staffId: viewMember.id,
                            month: selectedMonth,
                            recoveredBy: user?.name || "Admin",
                          })
                          await refreshAdvanceSummary()
                        }
                      } catch (dbError) {
                        console.warn('Database save failed, using localStorage fallback:', dbError)
                        const existsInLocal = (JSON.parse(localStorage.getItem('salary_slips') || '[]') as any[]).some((slip: any) =>
                          String(slip.month || "") === selectedMonth &&
                          String(slip.staffName || "").trim().toLowerCase() === viewMember.name.trim().toLowerCase()
                        )
                        if (existsInLocal) {
                          alert(`Salary slip already created for ${viewMember.name} in ${monthLabel(selectedMonth)}.`)
                          return
                        }
                        // Fallback to localStorage
                        const existingSlips = JSON.parse(localStorage.getItem('salary_slips') || '[]')
                        const newSlip = {
                          ...salarySlipData,
                          id: Date.now().toString(),
                          createdAt: new Date().toISOString()
                        }
                        existingSlips.push(newSlip)
                        localStorage.setItem('salary_slips', JSON.stringify(existingSlips))
                      }
                      
                      // Show success and close modal
                      await fetchAllSalarySlips()
                      resetSalarySlipModal()
                      setShowSalarySlipSuccess(true)
                      
                    } catch (error) {
                      console.error('Error generating PDF:', error)
                      alert('Error generating salary slip. Please try again.')
                    }
                  }}
                >
                  Generate & Download Slip
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showPayrollHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4" onClick={() => setShowPayrollHistory(false)}>
          <div className="w-full max-w-5xl rounded-[22px] border border-black/[0.08] bg-white/95 dark:bg-[hsl(var(--card))] overflow-hidden flex flex-col max-h-[90vh] shadow-[0_20px_60px_rgba(0,0,0,0.18)]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.06]">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-[#1d1d1f] dark:text-[hsl(var(--foreground))]">Payroll History</h3>
                <p className="text-[12px] text-[#86868b]">Paid employees and final amount by month</p>
              </div>
              <button type="button" className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-black/[0.06] cursor-pointer" onClick={() => setShowPayrollHistory(false)}><X className="h-4 w-4" /></button>
            </div>

            <div className="overflow-auto p-6">
              {uniqueAllSalarySlips.length === 0 ? (
                <p className="text-sm text-[hsl(var(--muted-foreground))]">No payroll records yet.</p>
              ) : (
                <div className="space-y-3">
                  {sortedPayrollMonths.map((month) => {
                    const slips = payrollHistoryByMonth[month]
                    const subtotal = slips.reduce((sum, slip) => sum + Number(slip.netSalary || 0), 0)
                    const currency = slips[0]?.currency || "PKR"
                    return (
                      <div key={month} className="rounded-[16px] border border-black/[0.06] bg-white">
                        <div className="px-4 py-3 border-b border-black/[0.05] flex items-center justify-between">
                          <div>
                            <p className="text-[13px] font-semibold text-[#1d1d1f]">{monthLabel(month)}</p>
                            <p className="text-[12px] text-[#86868b]">{slips.length} paid records</p>
                          </div>
                          <p className="text-[15px] font-semibold tabular-nums text-[#34c759]">{currency} {subtotal.toLocaleString()}</p>
                        </div>
                        <div className="p-3 space-y-2">
                          {slips.map((slip: any) => (
                            <div key={slip.id} className="rounded-[12px] bg-[#f5f5f7] p-3 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-[#1d1d1f]">{slip.staffName}</p>
                                <p className="text-[12px] text-[#86868b]">{slip.staffRole}</p>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <div className="text-right">
                                  <p className="text-[13px] font-semibold tabular-nums text-[#248a3d]">{slip.currency} {Number(slip.netSalary || 0).toLocaleString()}</p>
                                  <p className="text-[11px] text-[#86868b]">
                                    {slip.status === "draft" ? "Draft" : "Paid"}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  className="h-8 w-8 rounded-full inline-flex items-center justify-center text-[#86868b] hover:bg-[#ff3b30]/10 hover:text-[#ff3b30] cursor-pointer disabled:opacity-40"
                                  title="Delete payment history"
                                  disabled={deletingSlipId === slip.id}
                                  onClick={() => handleDeleteSalarySlip(slip)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showAdvanceModal && viewMember && isErpAdmin(user?.role) && (
        <StaffSalaryAdvanceModal
          staff={{
            id: viewMember.id,
            name: viewMember.name,
            role: viewMember.role,
            currency: viewMember.currency || "PKR",
          }}
          givenBy={user?.name || "Admin"}
          onClose={() => setShowAdvanceModal(false)}
          onUpdate={refreshAdvanceSummary}
        />
      )}

      {showMakeSalariesModal && staff.length > 0 && (
        <MakeSalariesModal
          staff={staff}
          advanceByStaff={advanceByStaff}
          existingSlips={allSalarySlips}
          initialMonth={makeSalariesInitialMonth}
          recoveredBy={user?.name || "Admin"}
          onClose={() => setShowMakeSalariesModal(false)}
          onSaved={async () => {
            await fetchAllSalarySlips()
            await refreshAdvanceSummary()
          }}
        />
      )}
    </div>
  )
}
