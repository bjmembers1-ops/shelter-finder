import test from 'node:test';
import assert from 'node:assert/strict';
import { validateShelter, validateReview, validatePhoto, inferRegion } from './validation.mjs';

const validShelter = () => ({
  name: 'Example shelter', contactName: 'Contact person', email: ' CONTACT@example.org ',
  phone: '+82 10 1234 5678', location: 'Jeju, South Korea', mainType: 'dogs', animalTypes: ['dogs', 'cats'],
});
const validReview = () => ({ shelterId: '01234567-89ab-cdef-0123-456789abcdef', name: 'Visitor', rating: 4, comment: 'Clear directions.' });

test('normalizes names/email, deduplicates animals, keeps absent scores null', () => {
  const result = validateShelter({ ...validShelter(), name: '  Example shelter  ', animalTypes: ['dogs', 'dogs'] });
  assert.equal(result.name, 'Example shelter');
  assert.equal(result.email, 'contact@example.org');
  assert.deepEqual(result.animal_types, ['dogs']);
  assert.equal(result.scored, false);
  for (const field of ['animals', 'workers', 'food', 'space']) assert.equal(result[field], null);
});
test('zero is a real score and zero coordinates are preserved', () => {
  const result = validateShelter({ ...validShelter(), animals: 0, mapDot: { lat: 0, lng: 0 } });
  assert.equal(result.scored, true);
  assert.equal(result.animals, 0);
  assert.equal(result.latitude, 0);
  assert.equal(result.longitude, 0);
});
test('rejects partial/invalid coordinates and noninteger scores', () => {
  for (const value of [{ latitude: 10 }, { latitude: 91, longitude: 0 }, { mapDot: { lat: NaN, lng: 0 } }, { animals: 2.5 }, { food: '12' }]) {
    assert.throws(() => validateShelter({ ...validShelter(), ...value }));
  }
});
test('rejects invalid contacts, unsafe URLs, and unknown animal types', () => {
  for (const value of [{ email: 'not-an-email' }, { phone: '123' }, { website: 'javascript:alert(1)' },
    { website: 'https://user:password@example.com' }, { animalTypes: ['dogs', 'reptiles'] }, { animalTypes: ['cats'] }]) {
    assert.throws(() => validateShelter({ ...validShelter(), ...value }));
  }
});
test('allows 120 Unicode characters rather than counting UTF-16 units', () => {
  assert.equal(validateShelter({ ...validShelter(), name: '🐕'.repeat(120) }).name, '🐕'.repeat(120));
  assert.throws(() => validateShelter({ ...validShelter(), name: '🐕'.repeat(121) }));
});
test('photo enforces data URL, image magic bytes, and max decoded size', () => {
  const png = 'data:image/png;base64,' + Buffer.from('\x89PNG\r\n\x1a\n', 'latin1').toString('base64');
  assert.equal(validatePhoto(png), png);
  assert.equal(validatePhoto(null), null);
  assert.throws(() => validatePhoto('data:image/png;base64,' + Buffer.from('<svg>bad</svg>').toString('base64')));
  assert.throws(() => validatePhoto('data:image/svg+xml;base64,PHN2Zz4='));
  assert.throws(() => validatePhoto('data:image/jpeg;base64,' + Buffer.alloc(750 * 1024 + 1).toString('base64')));
});
test('review validates target UUID, rating type, lengths, and trims text', () => {
  const result = validateReview({ ...validReview(), name: ' Visitor ', comment: ' Clear directions. ' });
  assert.equal(result.reviewer_name, 'Visitor');
  assert.equal(result.comment, 'Clear directions.');
  for (const value of [{ shelterId: 'not-a-uuid' }, { rating: 0 }, { rating: 6 }, { rating: '5' }, { comment: 'x' }, { name: 'x'.repeat(41) }]) {
    assert.throws(() => validateReview({ ...validReview(), ...value }));
  }
});
test('rejects arrays, null, and control characters', () => {
  for (const value of [null, [], 'text', 1]) assert.throws(() => validateShelter(value));
  assert.throws(() => validateShelter({ ...validShelter(), name: 'bad\u0000name' }));
});
test('assigns only Seoul or Jeju, including Korean and Seogwipo addresses', () => {
  for (const [location, region] of [['Seoul, South Korea', 'seoul'], ['서울특별시 중구', 'seoul'], ['Jeju, South Korea', 'jeju'], ['제주시 연동', 'jeju'], ['Seogwipo, South Korea', 'jeju'], ['서귀포시 중앙로', 'jeju']]) {
    assert.equal(validateShelter({ ...validShelter(), location }).region, region);
    assert.equal(inferRegion(location), region);
  }
  assert.equal(validateShelter({ ...validShelter(), region: 'seoul', location: 'Jung-gu, South Korea' }).region, 'seoul');
  for (const input of [{ region: 'busan' }, { region: '' }, { region: null }, { location: 'Unspecified region' }, { location: 'Seoul and Jeju branches' }]) {
    assert.throws(() => validateShelter({ ...validShelter(), ...input }));
  }
  assert.equal(validateShelter({ ...validShelter(), location: 'Legacy address', region: null }, { allowLegacyRegion: true }).region, null);
});
