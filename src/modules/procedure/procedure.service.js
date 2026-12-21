'use strict';

const mongoose = require('mongoose');
const ApiError = require('../../utils/ApiError');
const { parsePagination } = require('../../utils/pagination');
const { getTenantConnection } = require('../../db/tenantConnectionManager');
const { RESERVATION_STATUS } = require('../../config/constants');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isObjectId = (v) => /^[a-f0-9]{24}$/i.test(String(v));

/**
 * Turn the submitted materials into { item, itemName, quantity, isOptional }.
 * `item` may be an InventoryItem id, or (mobile form) its code or exact name.
 */
async function resolveMaterials(conn, materials = []) {
  const InventoryItem = conn.model('InventoryItem');
  const out = [];
  for (const m of materials) {
    let doc = null;
    if (isObjectId(m.item)) {
      doc = await InventoryItem.findById(m.item).select('name').lean();
    } else {
      const key = m.item.trim();
      doc = await InventoryItem.findOne({ code: key.toUpperCase() }).select('name').lean()
        || await InventoryItem.findOne({ name: new RegExp(`^${escapeRegex(key)}$`, 'i') }).select('name').lean();
    }
    if (!doc) throw ApiError.badRequest(`Inventory item not found: "${m.item}"`);
    out.push({
      item: doc._id,
      itemName: doc.name,
      quantity: m.quantity || 1,
      isOptional: !!m.isOptional,
    });
  }
  return out;
}

async function createProcedure(data, tenantSlug, userId) {
  const conn = await getTenantConnection(tenantSlug);
  const ProcedureTemplate = conn.model('ProcedureTemplate');

  const code = data.code.toUpperCase();
  if (await ProcedureTemplate.findOne({ code }).lean()) {
    throw ApiError.conflict('A procedure with this code already exists');
  }

  const doc = await ProcedureTemplate.create({
    ...data,
    code,
    requiredMaterials: await resolveMaterials(conn, data.requiredMaterials),
    createdBy: userId,
  });
  return doc.toObject();
}

async function listProcedures(query, tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const ProcedureTemplate = conn.model('ProcedureTemplate');
  const { skip, limit, page, sort } = parsePagination(query);

  const filter = { deletedAt: null };
  if (query.category) filter.category = query.category;
  if (query.search) {
    const re = new RegExp(escapeRegex(query.search), 'i');
    filter.$or = [{ name: re }, { code: re }];
  }

  const [items, total] = await Promise.all([
    ProcedureTemplate.find(filter)
      .populate('department', 'name')
      .sort(sort).skip(skip).limit(limit)
      .lean(),
    ProcedureTemplate.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

async function updateProcedure(id, data, tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const ProcedureTemplate = conn.model('ProcedureTemplate');

  const doc = await ProcedureTemplate.findById(id);
  if (!doc) throw ApiError.notFound('Procedure not found');

  if (data.code) {
    const code = data.code.toUpperCase();
    const clash = await ProcedureTemplate.findOne({ code, _id: { $ne: id } }).lean();
    if (clash) throw ApiError.conflict('A procedure with this code already exists');
    data.code = code;
  }
  if (data.requiredMaterials) {
    data.requiredMaterials = await resolveMaterials(conn, data.requiredMaterials);
  }

  doc.set(data);
  await doc.save();
  return doc.toObject();
}

/**
 * Quantity of each item held by active reservations in a branch.
 * InventoryItem has no reserved counter, so it is derived from reservations.
 */
async function getReservedByItem(conn, branchId, itemIds) {
  const MaterialReservation = conn.model('MaterialReservation');
  const rows = await MaterialReservation.aggregate([
    {
      $match: {
        branch: new mongoose.Types.ObjectId(branchId),
        status: RESERVATION_STATUS.RESERVED,
        deletedAt: null,
      },
    },
    { $unwind: '$items' },
    { $match: { 'items.status': 'reserved', 'items.item': { $in: itemIds } } },
    { $group: { _id: '$items.item', qty: { $sum: '$items.quantity' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.qty]));
}

async function checkAvailability(id, branchId, tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const ProcedureTemplate = conn.model('ProcedureTemplate');
  const InventoryItem = conn.model('InventoryItem');

  const proc = await ProcedureTemplate.findById(id).lean();
  if (!proc) throw ApiError.notFound('Procedure not found');

  const ids = proc.requiredMaterials.map((m) => m.item);
  const [stockDocs, reserved] = await Promise.all([
    InventoryItem.find({ _id: { $in: ids }, branch: branchId, isActive: true }).select('currentStock').lean(),
    getReservedByItem(conn, branchId, ids),
  ]);
  const stock = new Map(stockDocs.map((s) => [String(s._id), s.currentStock]));

  const items = proc.requiredMaterials.map((m) => {
    const key = String(m.item);
    const available = Math.max(0, (stock.get(key) || 0) - (reserved.get(key) || 0));
    return {
      item: key,
      itemName: m.itemName,
      required: m.quantity,
      available,
      sufficient: available >= m.quantity,
      isOptional: !!m.isOptional,
    };
  });
  const missingItems = items
    .filter((i) => !i.sufficient && !i.isOptional)
    .map(({ item, itemName, required, available }) => ({ item, itemName, required, available }));

  return {
    procedure: { _id: proc._id, name: proc.name, code: proc.code },
    ready: missingItems.length === 0,
    items,
    missingItems,
  };
}

module.exports = {
  createProcedure,
  listProcedures,
  updateProcedure,
  checkAvailability,
  getReservedByItem,
};
