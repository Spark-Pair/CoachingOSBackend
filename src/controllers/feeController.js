const mongoose = require('mongoose')
const FeeRecord = require('../models/FeeRecord')
const FeeVoucher = require('../models/FeeVoucher')
const FeeVoucherSequence = require('../models/FeeVoucherSequence')
const Student = require('../models/Student')

const FEE_PAGE_SIZE = 30

function getPage(value) {
  const page = Number.parseInt(value, 10)
  return Number.isInteger(page) && page > 0 ? page : 1
}

function buildDate(value) {
  if (!value) return undefined
  const date = new Date(String(value))
  return Number.isNaN(date.getTime()) ? undefined : date
}

function toInputDate(date) {
  return new Date(date).toISOString().slice(0, 10)
}

function toMonthValue(date) {
  return new Date(date).toISOString().slice(0, 7)
}

function isValidMonth(value) {
  if (!/^\d{4}-\d{2}$/.test(String(value || ''))) return false
  const date = new Date(`${value}-01T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 7) === value
}

function monthValuesBetween(startDate, endDate = new Date()) {
  const start = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1))
  const end = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), 1))
  const months = []

  while (start <= end) {
    months.push(start.toISOString().slice(0, 7))
    start.setUTCMonth(start.getUTCMonth() + 1)
  }

  return months
}

function serializeRecord(record) {
  return {
    ...record,
    id: record._id,
    studentId: record.studentId,
    classId: record.classId,
    paidDate: toInputDate(record.paidDate),
  }
}

async function listFees(req, res) {
  const page = getPage(req.query.page)
  const studentId = String(req.query.studentId || '').trim()
  const classId = String(req.query.classId || '').trim()
  const dateFrom = buildDate(req.query.dateFrom)
  const dateTo = buildDate(req.query.dateTo)

  const paidDate = {}
  if (dateFrom) paidDate.$gte = dateFrom
  if (dateTo) paidDate.$lte = dateTo

  const filter = {
    ...(studentId && mongoose.isValidObjectId(studentId) ? { studentId } : {}),
    ...(classId && mongoose.isValidObjectId(classId) ? { classId } : {}),
    ...(Object.keys(paidDate).length ? { paidDate } : {}),
  }

  const [total, records, summaryRecords] = await Promise.all([
    FeeRecord.countDocuments(filter),
    FeeRecord.find(filter)
      .sort({ paidDate: -1, createdAt: -1 })
      .skip((page - 1) * FEE_PAGE_SIZE)
      .limit(FEE_PAGE_SIZE)
      .lean(),
    FeeRecord.find(filter).select('amount paidDate').sort({ paidDate: -1 }).lean(),
  ])

  const collected = summaryRecords.reduce((sum, record) => sum + record.amount, 0)
  const latestPaid = summaryRecords[0]?.paidDate ? toInputDate(summaryRecords[0].paidDate) : ''

  return res.json({
    data: records.map(serializeRecord),
    pagination: {
      page,
      pageSize: FEE_PAGE_SIZE,
      total,
      pages: Math.max(1, Math.ceil(total / FEE_PAGE_SIZE)),
    },
    summary: {
      collected,
      paidRecords: summaryRecords.length,
      averagePaid: summaryRecords.length ? Math.round(collected / summaryRecords.length) : 0,
      latestPaid,
    },
  })
}

async function getStudentUnpaidMonths(req, res) {
  const studentId = String(req.params.studentId || '').trim()
  if (!mongoose.isValidObjectId(studentId)) {
    return res.status(404).json({ message: 'Student not found.' })
  }

  const student = await Student.findById(studentId).select('_id name rollNo classId className monthlyFee joiningDate status').lean()
  if (!student) {
    return res.status(404).json({ message: 'Student not found.' })
  }

  const paidRecords = await FeeRecord.find({ studentId: student._id }).select('month').lean()
  const paidMonths = new Set(paidRecords.map((record) => record.month))
  const joiningDate = new Date(student.joiningDate)
  const unpaidMonths = monthValuesBetween(joiningDate).filter((month) => !paidMonths.has(month))

  return res.json({
    student: { ...student, id: student._id },
    amount: student.monthlyFee,
    unpaidMonths,
  })
}

async function getFeeVoucherStudents(req, res) {
  const month = String(req.query.month || '').trim()
  if (!isValidMonth(month)) {
    return res.status(400).json({ message: 'A valid voucher month is required.' })
  }

  const monthStart = new Date(`${month}-01T00:00:00.000Z`)
  const nextMonthStart = new Date(monthStart)
  nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1)

  const students = await Student.find({
    status: 'Active',
    joiningDate: { $lt: nextMonthStart },
  })
    .sort({ className: 1, group: 1, rollNo: 1 })
    .select('_id name parentName group rollNo classId className monthlyFee joiningDate status')
    .lean()

  if (!students.length) return res.json({ data: [] })

  const studentIds = students.map((student) => student._id)
  const records = await FeeRecord.find({
    studentId: { $in: studentIds },
    month: { $lte: month },
  })
    .select('studentId month amount')
    .lean()

  const paidMonthsByStudent = new Map()
  for (const record of records) {
    const studentId = String(record.studentId)
    const paidMonths = paidMonthsByStudent.get(studentId) || new Map()
    paidMonths.set(record.month, record)
    paidMonthsByStudent.set(studentId, paidMonths)
  }

  const data = students.map((student) => {
    const id = String(student._id)
    const joiningMonth = toMonthValue(student.joiningDate)
    const paidMonths = paidMonthsByStudent.get(id) || new Map()
    let previousBalance = 0
    let cursor = new Date(`${joiningMonth}-01T00:00:00.000Z`)

    // Every month from joining through the month before this voucher is due.
    while (cursor.toISOString().slice(0, 7) < month) {
      const dueMonth = cursor.toISOString().slice(0, 7)
      if (!paidMonths.has(dueMonth)) previousBalance += Number(student.monthlyFee || 0)
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }

    const currentPayment = paidMonths.get(month)
    const rollNo = String(student.rollNo || '').trim()
    return {
      id,
      studentId: id,
      name: student.name,
      parentName: student.parentName,
      group: student.group || '',
      rollNo,
      classId: String(student.classId || ''),
      className: student.className,
      monthlyFee: Number(student.monthlyFee || 0),
      joiningDate: student.joiningDate,
      previousBalance,
      isCurrentMonthPaid: Boolean(currentPayment),
      currentPaidAmount: Number(currentPayment?.amount || 0),
    }
  })

  return res.json({ data })
}

async function nextFeeVoucherNumber(month) {
  let sequence
  try {
    sequence = await FeeVoucherSequence.findByIdAndUpdate(
      month,
      { $inc: { nextNumber: 1 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    )
  } catch (error) {
    // Concurrent first requests can race while inserting the monthly counter.
    if (error.code !== 11000) throw error
    sequence = await FeeVoucherSequence.findByIdAndUpdate(
      month,
      { $inc: { nextNumber: 1 } },
      { returnDocument: 'after' },
    )
  }

  const year = month.slice(2, 4)
  const monthNumber = month.slice(5, 7)
  return `${year}-${monthNumber}${String(sequence.nextNumber).padStart(3, '0')}`
}

async function assignFeeVoucherNumbers(req, res) {
  const month = String(req.body.month || '').trim()
  const requestedIds = Array.isArray(req.body.studentIds) ? req.body.studentIds.map((id) => String(id).trim()) : []
  const studentIds = [...new Set(requestedIds)]

  if (!isValidMonth(month) || !studentIds.length || studentIds.some((id) => !mongoose.isValidObjectId(id))) {
    return res.status(400).json({ message: 'A valid month and at least one valid student are required.' })
  }

  const monthStart = new Date(`${month}-01T00:00:00.000Z`)
  const nextMonthStart = new Date(monthStart)
  nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1)
  const eligibleStudents = await Student.find({
    _id: { $in: studentIds },
    status: 'Active',
    joiningDate: { $lt: nextMonthStart },
  }).select('_id').lean()
  const eligibleIds = new Set(eligibleStudents.map((student) => String(student._id)))

  if (studentIds.some((id) => !eligibleIds.has(id))) {
    return res.status(400).json({ message: 'One or more selected students are no longer eligible for this voucher month.' })
  }

  const data = []
  for (const studentId of studentIds) {
    let voucher = await FeeVoucher.findOne({ month, studentId }).lean()
    if (!voucher) {
      const voucherNo = await nextFeeVoucherNumber(month)
      try {
        voucher = await FeeVoucher.create({ month, studentId, voucherNo })
      } catch (error) {
        // Reuse the original number when the same student/month is assigned concurrently.
        if (error.code !== 11000) throw error
        voucher = await FeeVoucher.findOne({ month, studentId }).lean()
        if (!voucher) throw error
      }
    }
    data.push({ studentId, voucherNo: voucher.voucherNo })
  }

  return res.json({ data })
}

async function createFeeRecord(req, res) {
  const studentId = String(req.body.studentId || '').trim()
  const month = String(req.body.month || '').trim()
  const paidDate = buildDate(req.body.paidDate) || new Date()

  if (!mongoose.isValidObjectId(studentId) || !isValidMonth(month)) {
    return res.status(400).json({ message: 'A valid student and unpaid month are required.' })
  }

  const student = await Student.findById(studentId).select('_id name rollNo classId className monthlyFee joiningDate status').lean()
  if (!student) {
    return res.status(404).json({ message: 'Student not found.' })
  }

  const dueMonths = monthValuesBetween(new Date(student.joiningDate))
  if (!dueMonths.includes(month)) {
    return res.status(400).json({ message: 'Selected month is not due for this student.' })
  }

  try {
    const record = await FeeRecord.create({
      studentId: student._id,
      studentName: student.name,
      rollNo: student.rollNo,
      classId: student.classId,
      className: student.className,
      month,
      amount: student.monthlyFee,
      paidDate,
    })

    return res.status(201).json(serializeRecord(record.toObject()))
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'Fees for this month are already paid.' })
    }
    throw error
  }
}

async function deleteFeeRecord(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(404).json({ message: 'Fee record not found.' })
  }

  const record = await FeeRecord.findByIdAndDelete(req.params.id)
  if (!record) {
    return res.status(404).json({ message: 'Fee record not found.' })
  }

  return res.json({ id: record._id })
}

module.exports = {
  createFeeRecord,
  assignFeeVoucherNumbers,
  deleteFeeRecord,
  getFeeVoucherStudents,
  getStudentUnpaidMonths,
  listFees,
}
