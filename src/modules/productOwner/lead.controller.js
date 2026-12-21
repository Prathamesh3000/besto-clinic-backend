'use strict';

const Joi = require('joi');
const leadService = require('./lead.service');
const ApiResponse = require('../../utils/ApiResponse');

const createLeadSchema = Joi.object({
  clinicName: Joi.string().trim().min(2).max(150).required(),
  ownerName: Joi.string().trim().max(100).allow(''),
  email: Joi.string().trim().email().max(150).allow(''),
  phone: Joi.string().trim().max(30).allow(''),
  city: Joi.string().trim().max(100).allow(''),
  source: Joi.string().trim().max(100).allow(''),
  stage: Joi.string().valid(...leadService.STAGES),
  nextFollowUpAt: Joi.date().iso().allow(null),
  note: Joi.string().trim().max(1000).allow(''),
}).custom((v, helpers) => (
  v.email || v.phone ? v : helpers.message('Enter an email or a phone number so you can reach this lead')
));

const updateLeadSchema = Joi.object({
  stage: Joi.string().valid(...leadService.STAGES),
  nextFollowUpAt: Joi.date().iso().allow(null),
  lastContactedAt: Joi.date().iso().allow(null),
}).min(1);

const addNoteSchema = Joi.object({
  text: Joi.string().trim().min(1).max(1000).required(),
});

const actorOf = (req) => ({ userId: req.user.userId, name: req.user.name, email: req.user.email });

exports.createLeadSchema = createLeadSchema;
exports.updateLeadSchema = updateLeadSchema;
exports.addNoteSchema = addNoteSchema;

exports.listLeads = async (req, res) => {
  const { items, total, page, limit } = await leadService.listLeads(req.query);
  res.json(ApiResponse.paginated('Leads retrieved', items, { page, limit, total }));
};

exports.getSummary = async (_req, res) => {
  res.json(ApiResponse.success('Lead summary', await leadService.getLeadSummary()));
};

exports.updateLead = async (req, res) => {
  res.json(ApiResponse.success('Lead updated', await leadService.updateLead(req.params.slug, req.body, actorOf(req))));
};

exports.addNote = async (req, res) => {
  res.status(201).json(ApiResponse.created('Note added', await leadService.addNote(req.params.slug, req.body.text, actorOf(req))));
};

exports.createLead = async (req, res) => {
  res.status(201).json(ApiResponse.created('Lead added', await leadService.createLead(req.body, actorOf(req))));
};

exports.deleteLead = async (req, res) => {
  res.json(ApiResponse.success('Lead deleted', await leadService.deleteLead(req.params.slug)));
};
