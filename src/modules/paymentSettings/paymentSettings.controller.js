'use strict';

const service = require('./paymentSettings.service');
const ApiResponse = require('../../utils/ApiResponse');

exports.get = async (req, res) => {
  res.json(ApiResponse.success('Payment settings', await service.getPaymentSettings(req.tenantSlug)));
};

exports.update = async (req, res) => {
  res.json(ApiResponse.success('Payment settings saved', await service.updatePaymentSettings(req.body, req.user, req.tenantSlug)));
};

exports.uploadQr = async (req, res) => {
  res.json(ApiResponse.success('QR code saved', await service.uploadQr(req.body, req.user, req.tenantSlug)));
};

exports.removeQr = async (req, res) => {
  res.json(ApiResponse.success('QR code removed', await service.removeQr(req.user, req.tenantSlug)));
};
