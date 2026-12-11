'use strict';

/**
 * SMTP host safety. The clinic admin types the mail server, so without a check this endpoint
 * would let them make our server connect to arbitrary internal addresses (SSRF).
 * We therefore only connect to hosts that resolve to PUBLIC addresses, on mail ports only,
 * and connect to the resolved IP (TLS still checks the original hostname).
 */

const dns = require('dns').promises;
const net = require('net');
const ApiError = require('../../utils/ApiError');

const ALLOWED_PORTS = [25, 465, 587, 2525];

const PRESETS = Object.freeze({
  gmail:   { label: 'Gmail',          host: 'smtp.gmail.com',        port: 587 },
  outlook: { label: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587 },
  icloud:  { label: 'iCloud Mail',    host: 'smtp.mail.me.com',      port: 587 },
  yahoo:   { label: 'Yahoo',          host: 'smtp.mail.yahoo.com',   port: 587 },
  zoho:    { label: 'Zoho',           host: 'smtp.zoho.in',          port: 587 },
});

function isPrivateAddress(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::' || v.startsWith('fe80') || v.startsWith('fc') || v.startsWith('fd')) return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateAddress(mapped[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 10 || a === 127 || a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

/**
 * @returns {Promise<string>} a public IP the host resolves to
 * @throws ApiError 400 when the host is unusable or points at a private address
 */
async function resolvePublicHost(host, port) {
  if (!ALLOWED_PORTS.includes(Number(port))) {
    throw ApiError.badRequest(`SMTP port must be one of ${ALLOWED_PORTS.join(', ')}`);
  }
  if (!host || /\s/.test(host)) throw ApiError.badRequest('Enter a valid SMTP server name');
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw ApiError.badRequest('That SMTP server address is not allowed');
    return host;
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw ApiError.badRequest(`Could not find the SMTP server "${host}"`);
  }
  if (!records.length || records.some((r) => isPrivateAddress(r.address))) {
    throw ApiError.badRequest('That SMTP server address is not allowed');
  }
  return records[0].address;
}

module.exports = { PRESETS, ALLOWED_PORTS, isPrivateAddress, resolvePublicHost };
