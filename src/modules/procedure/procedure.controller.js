'use strict';

const service = require('./procedure.service');
const ApiResponse = require('../../utils/ApiResponse');

exports.create = async (req, res) => {
  const result = await service.createProcedure(req.body, req.tenantSlug, req.user.userId);
  res.status(201).json(ApiResponse.created('Procedure created', result));
};

exports.list = async (req, res) => {
  const { items, total, page, limit } = await service.listProcedures(req.query, req.tenantSlug);
  res.json(ApiResponse.paginated('Procedures retrieved', items, { total, page, limit }));
};

exports.update = async (req, res) => {
  const result = await service.updateProcedure(req.params.id, req.body, req.tenantSlug);
  res.json(ApiResponse.success('Procedure updated', result));
};

exports.checkAvailability = async (req, res) => {
  const result = await service.checkAvailability(req.params.id, req.query.branch, req.tenantSlug);
  res.json(ApiResponse.success('Availability checked', result));
};
