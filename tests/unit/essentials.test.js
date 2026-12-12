import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMERGENCY, countryCode, countryOfAddress, tripCountry, fcdoUrl, telHref, bookingPhones, DOC_KINDS, SAFETY_LEVELS } from '../../travel-planner/js/essentials.js';
import { SAFETY_TOOL } from '../../travel-planner/js/ai.js';

test('essentials: country names and addresses', () => {
  assert.equal(countryCode('France'), 'FR');
  assert.equal(countryCode('usa'), 'US');
  assert.equal(countryCode('Österreich'), 'AT');
  assert.equal(countryCode('Narnia'), '');
  assert.equal(countryOfAddress('Hotel Pennsylvania, 401 7th Ave, New York, NY 10001, USA'), 'US');
  assert.equal(countryOfAddress('1 Rue Y, 73700 Bourg-Saint-Maurice, France'), 'FR');
  assert.equal(countryOfAddress('Gatwick Airport, Horley RH6 0NP, UK'), 'GB');
  assert.equal(countryOfAddress('Résidence Le Ridge - Les Arcs - Location Vacances'), '');
});

test('essentials: the trip\'s country', () => {
  const ridge = { type: 'hotel', place: { name: 'Résidence Le Ridge - Les Arcs - Location Vacances' } };
  const parking = { type: 'parking', place: { name: 'Gatwick Airport, Horley RH6 0NP, UK' } };
  const car = { type: 'car', place: { name: 'Alamo, Aéroport Lyon Saint-Exupéry, 69125 Colombier-Saugnieu, France' } };
  assert.equal(tripCountry({}, [ridge, parking]), '', 'parking at home doesn\'t count');
  assert.equal(tripCountry({}, [ridge, parking, car]), 'FR');
  assert.equal(tripCountry({ destination: 'Les Arcs, France' }, [ridge]), 'FR');
  assert.equal(tripCountry({ country: 'CH' }, [car]), 'CH', 'chosen by hand wins');
  assert.equal(tripCountry({ safety: { data: { country: 'France' } } }, [ridge]), 'FR', 'else from the advice check');
});

test('essentials: numbers, links and the advice tool', () => {
  for (const [code, c] of Object.entries(EMERGENCY)) {
    assert.match(c.main, /^\d{2,5}$/, code);
    for (const [label, n] of c.more || []) { assert.ok(label); assert.match(n, /^\d{2,5}$/, code); }
  }
  assert.equal(EMERGENCY.FR.main, '112');
  assert.equal(EMERGENCY.US.main, '911');
  assert.equal(EMERGENCY.GB.main, '999');
  assert.equal(fcdoUrl('FR'), 'https://www.gov.uk/foreign-travel-advice/france');
  assert.equal(fcdoUrl(''), 'https://www.gov.uk/foreign-travel-advice');
  assert.equal(telHref('+44 (0)20 7946 0000'), 'tel:+442079460000');
  assert.equal(telHref('01234 567890'), 'tel:01234567890');
  assert.equal(telHref('n/a'), '');
  assert.deepEqual(bookingPhones([{ id: 'a', type: 'hotel', title: 'Le Ridge', phone: '+33 4 79 00 00 00', start: '2026-12-19' }, { id: 'b', type: 'flight' }]).map((x) => x.id), ['a']);
  assert.ok(DOC_KINDS.insurance && DOC_KINDS.contact);
  assert.match(SAFETY_TOOL.name, /^report_[a-z_]+$/);
  assert.deepEqual(SAFETY_TOOL.input_schema.properties.level.enum.sort(), Object.keys(SAFETY_LEVELS).sort());
  assert.deepEqual([...SAFETY_TOOL.input_schema.required].sort(), Object.keys(SAFETY_TOOL.input_schema.properties).sort(), 'strict: all fields required');
});
