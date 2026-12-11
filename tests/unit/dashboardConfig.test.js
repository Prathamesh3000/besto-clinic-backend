'use strict';

const logic = require('../../src/modules/dashboardConfig/dashboardConfig.logic');

const KEYS = ['stats', 'newPatients', 'revenue', 'appointments', 'schedule', 'queue', 'doctors', 'quickActions', 'alerts'];

describe('catalogue', () => {
  test('default order and shape', () => {
    expect(logic.CATALOGUE_KEYS).toEqual(KEYS);
    logic.WIDGET_CATALOGUE.forEach((w) => {
      expect(typeof w.label).toBe('string');
      expect(typeof w.description).toBe('string');
    });
  });
});

describe('mergeWidgets', () => {
  test('nothing saved -> catalogue defaults, all visible', () => {
    const m = logic.mergeWidgets(undefined);
    expect(m.map((w) => w.key)).toEqual(KEYS);
    expect(m.every((w) => w.visible)).toBe(true);
    expect(m[0]).toEqual({ key: 'stats', label: 'Key figures', description: expect.any(String), visible: true });
  });

  test('keeps saved order and visibility', () => {
    const m = logic.mergeWidgets([{ key: 'alerts', visible: false }, { key: 'stats', visible: true }]);
    expect(m.slice(0, 2).map((w) => [w.key, w.visible])).toEqual([['alerts', false], ['stats', true]]);
    expect(m).toHaveLength(KEYS.length);
  });

  test('drops unknown + duplicate saved keys, appends missing visible', () => {
    const m = logic.mergeWidgets([{ key: 'gone', visible: true }, { key: 'queue', visible: false }, { key: 'queue', visible: true }]);
    expect(m.map((w) => w.key)).toEqual(['queue', ...KEYS.filter((k) => k !== 'queue')]);
    expect(m[0].visible).toBe(false);
    expect(m.slice(1).every((w) => w.visible)).toBe(true);
  });
});

describe('validateWidgetsInput', () => {
  const all = (visible = true) => KEYS.map((key) => ({ key, visible }));
  const msg = (r) => r.errors[0].message;

  test('valid full list', () => {
    const r = logic.validateWidgetsInput({ widgets: all().reverse() });
    expect(r.errors).toEqual([]);
    expect(r.value.map((w) => w.key)).toEqual([...KEYS].reverse());
  });

  test('missing keys are appended visible', () => {
    const r = logic.validateWidgetsInput({ widgets: [{ key: 'alerts', visible: false }] });
    expect(r.value[0]).toEqual({ key: 'alerts', visible: false });
    expect(r.value).toHaveLength(KEYS.length);
    expect(r.value.slice(1).every((w) => w.visible)).toBe(true);
  });

  test.each([
    ['not a list', { widgets: 'x' }, /list/],
    ['unknown key', { widgets: [{ key: 'nope', visible: true }] }, /Unknown widget/],
    ['duplicate key', { widgets: [{ key: 'stats', visible: true }, { key: 'stats', visible: true }] }, /Duplicate/],
    ['non-boolean visible', { widgets: [{ key: 'stats', visible: 'yes' }] }, /visible must be/],
  ])('rejects %s', (_n, body, re) => {
    const r = logic.validateWidgetsInput(body);
    expect(r.value).toBeNull();
    expect(msg(r)).toMatch(re);
  });

  test('rejects when all widgets hidden', () => {
    const r = logic.validateWidgetsInput({ widgets: all(false) });
    expect(r.value).toBeNull();
    expect(msg(r)).toMatch(/At least one widget/);
  });

  test('partial list hiding the only listed widget is OK (missing ones appended visible)', () => {
    expect(logic.validateWidgetsInput({ widgets: [{ key: 'stats', visible: false }] }).errors).toEqual([]);
  });
});
