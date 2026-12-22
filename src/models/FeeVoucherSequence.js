const mongoose = require('mongoose')

const feeVoucherSequenceSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  nextNumber: { type: Number, min: 0, default: 0, required: true },
})

module.exports = mongoose.model('FeeVoucherSequence', feeVoucherSequenceSchema)
