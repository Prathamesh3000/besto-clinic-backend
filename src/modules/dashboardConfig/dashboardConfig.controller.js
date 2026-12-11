'use strict';

const service = require('./dashboardConfig.service');
const ApiResponse = require('../../utils/ApiResponse');

exports.get = async (req, res) => {
  const data = await service.getConfig(req.tenantSlug);
  res.json(ApiResponse.success('Dashboard layout retrieved', data));
};

exports.update = async (req, res) => {
  const data = await service.updateConfig(req.body, req.user, req.tenantSlug);
  res.json(ApiResponse.success('Dashboard layout updated', data));
};

exports.reset = async (req, res) => {
  const data = await service.resetConfig(req.tenantSlug);
  res.json(ApiResponse.success('Dashboard layout reset', data));
};
