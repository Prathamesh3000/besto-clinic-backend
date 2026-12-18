'use strict';

const authService = require('./auth.service');
const ApiResponse = require('../../utils/ApiResponse');
const ApiError = require('../../utils/ApiError');
const Clinic = require('../../models/platform/Clinic');
const passwordReset = require('./passwordReset.service');

exports.register = async (req, res) => {
  const result = await authService.register(req.body, req.tenantSlug);
  res.status(201).json(ApiResponse.created('Registration successful', result));
};

exports.login = async (req, res) => {
  const result = await authService.login(req.body, req.tenantSlug);
  res.status(200).json(ApiResponse.success('Login successful', result));
};

exports.refresh = async (req, res) => {
  const tokens = await authService.refreshTokens(req.body.refreshToken, req.tenantSlug);
  res.status(200).json(ApiResponse.success('Token refreshed', tokens));
};

exports.logout = async (req, res) => {
  await authService.logout(req.user.jti, req.user.userId, req.body.deviceId);
  res.status(200).json(ApiResponse.success('Logged out successfully'));
};

exports.forgotPassword = async (req, res) => {
  // Tenant comes from the x-tenant-id header. Token is emailed, never returned.
  const clinic = await Clinic.findOne({ slug: req.tenantSlug, deletedAt: null }).select('slug clinicCode').lean();
  if (clinic) await passwordReset.requestTenantReset(req.body.email, clinic);
  res.status(200).json(ApiResponse.success(passwordReset.GENERIC_MESSAGE));
};

exports.resetPassword = async (req, res) => {
  const clinic = await Clinic.findOne({ slug: req.tenantSlug, deletedAt: null }).select('slug clinicCode').lean();
  if (!clinic) throw ApiError.badRequest('This reset link is invalid or has expired. Please request a new one.');
  await passwordReset.resetTenantPassword({ token: req.body.token, newPassword: req.body.password, clinic });
  res.status(200).json(ApiResponse.success('Password reset successful — please login'));
};

exports.platformForgotPassword = async (req, res) => {
  await passwordReset.requestPlatformReset(req.body.email);
  res.status(200).json(ApiResponse.success(passwordReset.GENERIC_MESSAGE));
};

exports.platformResetPassword = async (req, res) => {
  await passwordReset.resetPlatformPassword({ token: req.body.token, newPassword: req.body.newPassword });
  res.status(200).json(ApiResponse.success('Password reset successful — please sign in'));
};

exports.me = async (req, res) => {
  const { getTenantModel } = require('../../db/dbManager');
  const { getEffectivePermissions, clearUserPermissionCache } = require('../role/role.service');
  const User = await getTenantModel(req, 'User');
  const user = await User.findById(req.user.userId);
  clearUserPermissionCache(req.tenantSlug, req.user.userId); // /me is how the app refreshes — never serve a stale grant
  const permissions = user ? await getEffectivePermissions(user.role, user._id, req.tenantSlug) : [];
  res.status(200).json(ApiResponse.success('Current user', { ...user.toJSON(), permissions }));
};

exports.platformLogin = async (req, res) => {
  const result = await authService.platformLogin(req.body);
  res.status(200).json(ApiResponse.success('Platform login successful', result));
};

exports.registerDevice = async (req, res) => {
  await authService.registerDeviceToken(req.user.userId, req.body, req.tenantSlug);
  res.status(200).json(ApiResponse.success('Device registered'));
};

exports.updateReminderSettings = async (req, res) => {
  const result = await authService.updateReminderSettings(req.user.userId, req.body, req.tenantSlug);
  res.status(200).json(ApiResponse.success('Reminder settings updated', result));
};

exports.testNotification = async (req, res) => {
  const fcmService = require('../../services/fcm.service');
  const { isFirebaseAvailable } = require('../../config/firebase');

  if (!isFirebaseAvailable()) {
    return res.status(503).json(ApiResponse.error('Firebase is not configured on this server'));
  }

  const { type = 'general', title, body } = req.body;

  const payloads = {
    appointment_reminder: {
      title: title || 'Test Appointment Reminder',
      body: body || 'This is a test appointment reminder from BestoClinic. Will you attend?',
      data: {
        type: 'appointment_reminder',
        appointmentId: 'test-appt-000',
        patientId: '',
        doctorName: 'Dr. Test',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        actions: JSON.stringify(['confirm', 'decline']),
      },
    },
    care_reminder: {
      title: title || 'Test Care Reminder: Take Medicine',
      body: body || 'This is a test care reminder from BestoClinic.',
      data: {
        type: 'care_reminder',
        reminderId: 'test-reminder-000',
        taskId: 'test-task-000',
        prescriptionId: '',
        patientId: '',
        taskTitle: 'Take Medicine',
        actions: JSON.stringify(['done', 'skip']),
      },
    },
    general: {
      title: title || 'BestoClinic Test Notification',
      body: body || 'If you can see this, push notifications are working correctly!',
      data: { type: 'general' },
    },
  };

  const payload = payloads[type];
  await fcmService.sendToUser(req.user.userId, req.tenantSlug, payload);

  res.status(200).json(ApiResponse.success(`Test ${type} notification sent`, { type }));
};
