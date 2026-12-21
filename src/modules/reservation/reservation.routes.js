'use strict';

const router = require('express').Router();
const ctrl = require('./reservation.controller');
const { validate } = require('../../middleware/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { authenticate } = require('../../middleware/authenticate');
const { tenantResolver } = require('../../middleware/tenantResolver');
const { authorize } = require('../../middleware/authorize');
const { PERMISSIONS } = require('../../config/permissions');
const { idParamSchema, createReservationSchema } = require('./reservation.validator');

router.use(tenantResolver(), authenticate());

router.post('/',
  authorize(PERMISSIONS.INVENTORY_UPDATE),
  validate(createReservationSchema),
  asyncHandler(ctrl.create),
);

// :id is the appointment id
router.get('/:id',
  validate(idParamSchema, { source: 'params' }),
  authorize(PERMISSIONS.INVENTORY_READ),
  asyncHandler(ctrl.getByAppointment),
);

// :id is the reservation id
router.delete('/:id',
  validate(idParamSchema, { source: 'params' }),
  authorize(PERMISSIONS.INVENTORY_UPDATE),
  asyncHandler(ctrl.release),
);

module.exports = router;
