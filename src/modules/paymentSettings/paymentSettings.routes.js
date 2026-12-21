'use strict';

const router = require('express').Router();
const ctrl = require('./paymentSettings.controller');
const { validate } = require('../../middleware/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { authenticate } = require('../../middleware/authenticate');
const { tenantResolver } = require('../../middleware/tenantResolver');
const { authorize } = require('../../middleware/authorize');
const { PERMISSIONS } = require('../../config/permissions');
const { updatePaymentSettingsSchema, uploadQrSchema } = require('./paymentSettings.validator');

router.use(authenticate(), tenantResolver());

router.get('/', authorize(PERMISSIONS.CLINIC_READ), asyncHandler(ctrl.get));
router.put('/', authorize(PERMISSIONS.CLINIC_UPDATE), validate(updatePaymentSettingsSchema), asyncHandler(ctrl.update));
router.post('/qr', authorize(PERMISSIONS.CLINIC_UPDATE), validate(uploadQrSchema), asyncHandler(ctrl.uploadQr));
router.delete('/qr', authorize(PERMISSIONS.CLINIC_UPDATE), asyncHandler(ctrl.removeQr));

module.exports = router;
