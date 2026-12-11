'use strict';

const service = require('./emailSettings.service');
const ApiResponse = require('../../utils/ApiResponse');
const { PRESETS } = require('./smtpHost');

exports.get = async (req, res) => {
  res.json(ApiResponse.success('Email settings', { ...(await service.getStatus(req.tenantSlug)), presets: PRESETS }));
};
exports.save = async (req, res) => {
  res.json(ApiResponse.success('Verification code sent', await service.saveAndSendCode(req.tenantSlug, req.body, req.user)));
};
exports.resend = async (req, res) => {
  res.json(ApiResponse.success('Verification code sent', await service.resendCode(req.tenantSlug)));
};
exports.verify = async (req, res) => {
  res.json(ApiResponse.success('Email approved', await service.verifyCode(req.tenantSlug, req.body.code, req.user)));
};
exports.remove = async (req, res) => {
  res.json(ApiResponse.success('Email removed', await service.remove(req.tenantSlug)));
};
