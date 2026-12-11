'use strict';

const router = require('express').Router();
const ctrl = require('./dashboardConfig.controller');
const { validate } = require('../../middleware/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { authenticate } = require('../../middleware/authenticate');
const { tenantResolver } = require('../../middleware/tenantResolver');
const { authorize } = require('../../middleware/authorize');
const { PERMISSIONS } = require('../../config/permissions');
const { updateDashboardConfigSchema } = require('./dashboardConfig.validator');

router.use(authenticate(), tenantResolver());

// Any signed-in staff member may read the layout (not sensitive).
router.get('/', asyncHandler(ctrl.get));

router.put(
  '/',
  authorize(PERMISSIONS.CLINIC_UPDATE),
  validate(updateDashboardConfigSchema),
  asyncHandler(ctrl.update),
);

router.post('/reset', authorize(PERMISSIONS.CLINIC_UPDATE), asyncHandler(ctrl.reset));

module.exports = router;
