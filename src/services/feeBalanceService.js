const FeeRecord = require('../models/FeeRecord')
const { getPakistanDateKey } = require('../utils/date')

function getCurrentFeeMonth() {
  return getPakistanDateKey().slice(0, 7)
}

async function getCurrentMonthlyFeeBalances(students, throughMonth = getCurrentFeeMonth()) {
  const balances = new Map()
  if (!students.length) return balances

  const studentIds = students.map((student) => student._id || student.id)
  const records = await FeeRecord.find({
    studentId: { $in: studentIds },
    month: { $lte: throughMonth },
  }).select('studentId month').lean()

  const paidMonthsByStudent = new Map()
  for (const record of records) {
    const studentId = String(record.studentId)
    const paidMonths = paidMonthsByStudent.get(studentId) || new Set()
    paidMonths.add(record.month)
    paidMonthsByStudent.set(studentId, paidMonths)
  }

  for (const student of students) {
    const id = String(student._id || student.id)
    const joiningMonth = new Date(student.joiningDate).toISOString().slice(0, 7)
    const paidMonths = paidMonthsByStudent.get(id) || new Set()
    let balance = 0
    let cursor = new Date(`${joiningMonth}-01T00:00:00.000Z`)

    while (cursor.toISOString().slice(0, 7) <= throughMonth) {
      const dueMonth = cursor.toISOString().slice(0, 7)
      if (!paidMonths.has(dueMonth)) balance += Number(student.monthlyFee || 0)
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }

    balances.set(id, balance)
  }

  return balances
}

module.exports = {
  getCurrentFeeMonth,
  getCurrentMonthlyFeeBalances,
}
