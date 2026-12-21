'use strict';

const ApiError = require('../../utils/ApiError');
const { getTenantConnection } = require('../../db/tenantConnectionManager');
const { RESERVATION_STATUS, INVENTORY_TRANSACTION_TYPE } = require('../../config/constants');
const { getReservedByItem } = require('../procedure/procedure.service');

const POPULATE_PROCEDURE = { path: 'procedure', select: 'name code category' };

/** Reserve the materials a procedure needs for one appointment. */
async function createReservation({ appointmentId, procedureId, branch, notes }, tenantSlug, userId) {
  const conn = await getTenantConnection(tenantSlug);
  const Appointment = conn.model('Appointment');
  const ProcedureTemplate = conn.model('ProcedureTemplate');
  const InventoryItem = conn.model('InventoryItem');
  const InventoryTransaction = conn.model('InventoryTransaction');
  const MaterialReservation = conn.model('MaterialReservation');

  const [appointment, procedure] = await Promise.all([
    Appointment.findById(appointmentId).select('patient branch').lean(),
    ProcedureTemplate.findById(procedureId).lean(),
  ]);
  if (!appointment) throw ApiError.notFound('Appointment not found');
  if (!procedure || !procedure.isActive) throw ApiError.notFound('Procedure not found');
  if (!procedure.requiredMaterials.length) {
    throw ApiError.badRequest('This procedure has no required materials to reserve');
  }

  const existing = await MaterialReservation.findOne({
    appointment: appointmentId,
    status: RESERVATION_STATUS.RESERVED,
  }).lean();
  if (existing) throw ApiError.conflict('Materials are already reserved for this appointment');

  const ids = procedure.requiredMaterials.map((m) => m.item);
  const [stockDocs, reserved] = await Promise.all([
    InventoryItem.find({ _id: { $in: ids }, branch, isActive: true }).select('currentStock').lean(),
    getReservedByItem(conn, branch, ids),
  ]);
  const stock = new Map(stockDocs.map((s) => [String(s._id), s.currentStock]));
  const availableOf = (id) => Math.max(0, (stock.get(String(id)) || 0) - (reserved.get(String(id)) || 0));

  const items = [];
  const short = [];
  for (const m of procedure.requiredMaterials) {
    const available = availableOf(m.item);
    if (available >= m.quantity) {
      items.push({ item: m.item, itemName: m.itemName, quantity: m.quantity, status: 'reserved' });
    } else if (!m.isOptional) {
      short.push(`${m.itemName} (need ${m.quantity}, have ${available})`);
    }
  }
  if (short.length) {
    throw ApiError.conflict(`Insufficient stock: ${short.join(', ')}`);
  }

  const reservation = await MaterialReservation.create({
    appointment: appointmentId,
    patient: appointment.patient,
    procedure: procedureId,
    items,
    branch,
    notes: notes || undefined,
    reservedBy: userId,
  });

  await InventoryTransaction.insertMany(items.map((i) => {
    const current = stock.get(String(i.item)) || 0;
    const held = reserved.get(String(i.item)) || 0;
    return {
      item: i.item,
      type: INVENTORY_TRANSACTION_TYPE.RESERVED,
      quantity: i.quantity,
      previousStock: current,
      newStock: current,
      previousReserved: held,
      newReserved: held + i.quantity,
      reason: `Reserved for procedure ${procedure.code}`,
      reference: reservation._id,
      referenceModel: 'MaterialReservation',
      patient: appointment.patient,
      branch,
      performedBy: userId,
    };
  }));

  return MaterialReservation.findById(reservation._id).populate(POPULATE_PROCEDURE).lean();
}

/** Current reservation for an appointment (active first, else most recent). */
async function getByAppointment(appointmentId, tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const MaterialReservation = conn.model('MaterialReservation');

  const list = await MaterialReservation.find({ appointment: appointmentId })
    .populate(POPULATE_PROCEDURE)
    .sort({ createdAt: -1 })
    .lean();
  const found = list.find((r) => r.status === RESERVATION_STATUS.RESERVED) || list[0];
  if (!found) throw ApiError.notFound('No reservation found for this appointment');
  return found;
}

/** Release a reservation, freeing the held stock. */
async function releaseReservation(id, tenantSlug, userId) {
  const conn = await getTenantConnection(tenantSlug);
  const MaterialReservation = conn.model('MaterialReservation');
  const InventoryItem = conn.model('InventoryItem');
  const InventoryTransaction = conn.model('InventoryTransaction');

  const reservation = await MaterialReservation.findById(id);
  if (!reservation) throw ApiError.notFound('Reservation not found');
  if (reservation.status !== RESERVATION_STATUS.RESERVED) {
    throw ApiError.badRequest(`Reservation is already ${reservation.status}`);
  }

  const ids = reservation.items.filter((i) => i.status === 'reserved').map((i) => i.item);
  const stockDocs = await InventoryItem.find({ _id: { $in: ids } }).select('currentStock').lean();
  const stock = new Map(stockDocs.map((s) => [String(s._id), s.currentStock]));
  const heldBefore = reservation.branch
    ? await getReservedByItem(conn, String(reservation.branch), ids)
    : new Map();

  const released = [];
  for (const i of reservation.items) {
    if (i.status === 'reserved') {
      released.push(i);
      i.status = 'released';
    }
  }
  reservation.status = RESERVATION_STATUS.RELEASED;
  reservation.releasedAt = new Date();
  await reservation.save();

  if (released.length) {
    await InventoryTransaction.insertMany(released.map((i) => {
      const current = stock.get(String(i.item)) || 0;
      const held = heldBefore.get(String(i.item)) || 0;
      return {
        item: i.item,
        type: INVENTORY_TRANSACTION_TYPE.RELEASED,
        quantity: i.quantity,
        previousStock: current,
        newStock: current,
        previousReserved: held,
        newReserved: Math.max(0, held - i.quantity),
        reason: 'Reservation released',
        reference: reservation._id,
        referenceModel: 'MaterialReservation',
        patient: reservation.patient,
        branch: reservation.branch,
        performedBy: userId,
      };
    }));
  }

  return MaterialReservation.findById(id).populate(POPULATE_PROCEDURE).lean();
}

module.exports = { createReservation, getByAppointment, releaseReservation };
