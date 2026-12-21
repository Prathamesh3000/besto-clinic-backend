'use strict';

const service = require('./platformPatient.service');
const ApiResponse = require('../../utils/ApiResponse');
const { verifyPlatformPatientToken } = require('../../utils/tokenHelper');

exports.register = async (req, res) => {
  const result = await service.register(req.body);
  res.status(201).json(ApiResponse.created('Account created', result));
};

exports.login = async (req, res) => {
  const result = await service.login(req.body);
  res.json(ApiResponse.success('Login successful', result));
};

exports.refresh = async (req, res) => {
  const result = await service.refresh(req.body.refreshToken);
  res.json(ApiResponse.success('Token refreshed', result));
};

exports.logout = async (req, res) => {
  let jti;
  try {
    jti = verifyPlatformPatientToken(req.headers.authorization.split(' ')[1], 'access').jti;
  } catch { /* already validated by middleware */ }
  await service.logout(req.platformPatient.id, req.body?.deviceId, jti);
  res.json(ApiResponse.success('Logged out'));
};

exports.me = async (req, res) => {
  const result = await service.me(req.platformPatient.id);
  res.json(ApiResponse.success('Profile retrieved', result));
};

exports.enterClinic = async (req, res) => {
  const result = await service.enterClinic(req.platformPatient.id, req.body);
  res.json(ApiResponse.success('Entered clinic', result));
};
