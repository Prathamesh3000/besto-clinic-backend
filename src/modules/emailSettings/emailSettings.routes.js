'use strict';

const router = require('express').Router();
const ctrl = require('./emailSettings.controller');
const { validate } = require('../../middleware/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { authenticate } = require('../../middleware/authenticate');
const { tenantResolver } = require('../../middleware/tenantResolver');
const { authorize } = require('../../middleware/authorize');
const { PERMISSIONS } = require('../../config/permissions');
const { saveSchema, verifySchema } = require('./emailSettings.validator');

// Clinic admins only: this holds a mail-account login.
router.use(authenticate(), tenantResolver(), authorize(PERMISSIONS.CLINIC_UPDATE));

router.get('/', asyncHandler(ctrl.get));
router.put('/', validate(saveSchema), asyncHandler(ctrl.save));
router.post('/resend', asyncHandler(ctrl.resend));
router.post('/verify', validate(verifySchema), asyncHandler(ctrl.verify));
router.delete('/', asyncHandler(ctrl.remove));

module.exports = router;
