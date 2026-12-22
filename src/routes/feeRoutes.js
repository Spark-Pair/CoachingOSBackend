const express = require('express')
const {
  assignFeeVoucherNumbers,
  createFeeRecord,
  deleteFeeRecord,
  getFeeVoucherStudents,
  getStudentUnpaidMonths,
  listFees,
} = require('../controllers/feeController')
const requireAuth = require('../middleware/auth')

const router = express.Router()

router.use(requireAuth)

router.get('/', listFees)
router.get('/vouchers', getFeeVoucherStudents)
router.post('/vouchers/serials', assignFeeVoucherNumbers)
router.post('/', createFeeRecord)
router.get('/students/:studentId/unpaid-months', getStudentUnpaidMonths)
router.delete('/:id', deleteFeeRecord)

module.exports = router
