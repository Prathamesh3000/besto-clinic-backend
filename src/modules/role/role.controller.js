'use strict';

const roleService = require('./role.service');
const ApiResponse = require('../../utils/ApiResponse');

exports.list = async (req, res) => {
  const { items, total, page, limit } = await roleService.listRoles(req.query, req.tenantSlug);
  res.json(ApiResponse.paginated('Roles retrieved', items, { page, limit, total }));
};

exports.getBySlug = async (req, res) => {
  const role = await roleService.getRoleBySlug(req.params.slug, req.tenantSlug);
  res.json(ApiResponse.success('Role retrieved', role));
};

exports.create = async (req, res) => {
  const role = await roleService.createRole(req.body, req.tenantSlug);
  res.status(201).json(ApiResponse.created('Role created', role));
};

exports.update = async (req, res) => {
  const role = await roleService.updateRole(req.params.slug, req.body, req.tenantSlug);
  res.json(ApiResponse.success('Role updated', role));
};

exports.remove = async (req, res) => {
  await roleService.deleteRole(req.params.slug, req.tenantSlug);
  res.json(ApiResponse.deleted('Role deleted'));
};

// Modules that belong to the platform owner, not to a clinic's roles.
const PLATFORM_ONLY_GROUPS = new Set(['auth', 'legacy', 'plan', 'promotion', 'tenant', 'featureFlag', 'subscription', 'job', 'application', 'credit']);

exports.permissionCatalog = async (req, res) => {
  const { PERMISSIONS } = require('../../config/permissions');
  const groups = {};
  for (const key of Object.values(PERMISSIONS)) {
    const [group] = key.split(':');
    if (PLATFORM_ONLY_GROUPS.has(group)) continue;
    (groups[group] = groups[group] || []).push(key);
  }
  res.json(ApiResponse.success('Permission catalog', {
    groups: Object.entries(groups).map(([key, perms]) => ({ key, perms })),
  }));
};
