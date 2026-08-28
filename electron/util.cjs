const Decimal = require('decimal.js');
const crypto = require('node:crypto');

const KG_SCALE = new Decimal(1000);
const MONEY_SCALE = new Decimal(100);

function toKgm(value) {
  return new Decimal(value || 0).times(KG_SCALE).toNearest(1).toNumber();
}

function fromKgm(value) {
  return new Decimal(value || 0).div(KG_SCALE).toFixed(3);
}

function kgmToTon(value) {
  return new Decimal(value || 0).div(1000000).toFixed(3);
}

function toCents(value) {
  return new Decimal(value || 0).times(MONEY_SCALE).toNearest(1).toNumber();
}

function fromCents(value) {
  return new Decimal(value || 0).div(MONEY_SCALE).toFixed(2);
}

function calculateLineTotalCents(weightKgm, ratePerKgCents) {
  return new Decimal(weightKgm || 0).times(ratePerKgCents || 0).div(1000).toNearest(1).toNumber();
}

function randomRef(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

function nowIso() {
  return new Date().toISOString();
}

module.exports = {
  toKgm,
  fromKgm,
  kgmToTon,
  toCents,
  fromCents,
  calculateLineTotalCents,
  randomRef,
  nowIso,
};
