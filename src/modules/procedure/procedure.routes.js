'use strict';

const router = require('express').Router();
const ctrl = require('./procedure.controller');
const { validate } = require('../../middleware/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { authenticate } = require('../../middleware/authenticate');
const { tenantResolver } = require('../../middleware/tenantResolver');
const { authorize } = require('../../middleware/authorize');
const { PERMISSIONS } = require('../../config/permissions');
const {
  idParamSchema,
  createProcedureSchema,
  updateProcedureSchema,
  availabilityQuerySchema,
} = require('./procedure.validator');

router.use(tenantResolver(), authenticate());

router.get('/',
  authorize(PERMISSIONS.INVENTORY_READ),
  asyncHandler(ctrl.list),
);

router.post('/',
  authorize(PERMISSIONS.INVENTORY_CREATE),
  validate(createProcedureSchema),
  asyncHandler(ctrl.create),
);

router.get('/:id/check-availability',
  validate(idParamSchema, { source: 'params' }),
  validate(availabilityQuerySchema, { source: 'query' }),
  authorize(PERMISSIONS.INVENTORY_READ),
  asyncHandler(ctrl.checkAvailability),
);

router.put('/:id',
  validate(idParamSchema, { source: 'params' }),
  authorize(PERMISSIONS.INVENTORY_UPDATE),
  validate(updateProcedureSchema),
  asyncHandler(ctrl.update),
);

module.exports = router;
