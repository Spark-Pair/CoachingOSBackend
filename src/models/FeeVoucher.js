const mongoose = require('mongoose')

const feeVoucherSchema = new mongoose.Schema(
  {
    month: { type: String, match: /^\d{4}-\d{2}$/, required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    voucherNo: { type: String, required: true, unique: true, trim: true },
  },
  { timestamps: true },
)

feeVoucherSchema.index({ month: 1, studentId: 1 }, { unique: true })

module.exports = mongoose.model('FeeVoucher', feeVoucherSchema)
