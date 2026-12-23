// Dependency-free validation shared by both public Edge Functions.
export class ValidationError extends Error {
  constructor(message) { super(message); this.name = 'ValidationError'; }
}

const types = new Set(['dogs', 'cats', 'rabbits', 'birds', 'other']);
const scoreFields = ['animals', 'workers', 'food', 'space'];
const utfLength = value => [...value].length;

export function inferRegion(location) {
  if (typeof location !== 'string') return null;
  const seoul = /(?:^|[^a-z])seoul(?:$|[^a-z])|서울/iu.test(location);
  const jeju = /(?:^|[^a-z])(?:jeju|seogwipo)(?:$|[^a-z])|제주|서귀포/iu.test(location);
  return seoul === jeju ? null : seoul ? 'seoul' : 'jeju';
}

function validateRegion(data, location, allowLegacyRegion) {
  if (Object.hasOwn(data, 'region')) {
    if (['seoul', 'jeju'].includes(data.region)) return data.region;
    if (data.region === null && allowLegacyRegion) return inferRegion(location);
    throw new ValidationError('Region must be Seoul or Jeju.');
  }
  const region = inferRegion(location);
  if (region || allowLegacyRegion) return region;
  throw new ValidationError('Choose Seoul or Jeju, or include the region in the location.');
}

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('Expected a JSON object.');
  }
  return value;
}

function text(value, label, min, max) {
  if (typeof value !== 'string') throw new ValidationError(`${label} is required.`);
  const result = value.trim();
  if (utfLength(result) < min || utfLength(result) > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) {
    throw new ValidationError(`${label} must contain ${min}–${max} characters.`);
  }
  return result;
}

function nullableNumber(value, label, min, max, integer = false) {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new ValidationError(`${label} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}.`);
  }
  return value;
}

export function validatePhoto(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 1024023) throw new ValidationError('Photo must be 750 KB or smaller.');
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) throw new ValidationError('Photo must be a base64 PNG, JPEG, or WebP image.');
  let bytes;
  try { bytes = atob(match[2]); } catch { throw new ValidationError('Photo has invalid base64 data.'); }
  if (bytes.length > 750 * 1024) throw new ValidationError('Photo must be 750 KB or smaller.');
  const signature = match[1] === 'png'
    ? bytes.startsWith('\x89PNG\r\n\x1a\n')
    : match[1] === 'jpeg'
      ? bytes.startsWith('\xff\xd8\xff')
      : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
  if (!signature) throw new ValidationError('Photo content does not match its image type.');
  return value;
}

export function validateShelter(input, { allowLegacyRegion = false } = {}) {
  const data = object(input);
  const name = text(data.name, 'Shelter name', 2, 120);
  const contact_name = text(data.contactName ?? data.contact_name, 'Contact name', 2, 120);
  const email = text(data.email, 'Email', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Enter a valid email address.');
  const phone = text(data.phone, 'Phone', 7, 40);
  const phoneDigits = phone.replace(/\D/g, '');
  if (phoneDigits.length < 7 || phoneDigits.length > 20) throw new ValidationError('Phone must contain 7–20 digits.');
  const location = text(data.location, 'Location', 4, 300);
  const region = validateRegion(data, location, allowLegacyRegion);
  let website = null;
  if (data.website != null && data.website !== '') {
    website = text(data.website, 'Website', 1, 500);
    let url;
    try { url = new URL(website); } catch { throw new ValidationError('Enter a valid website URL.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) {
      throw new ValidationError('Website must use http or https without embedded credentials.');
    }
  }
  const main_type = data.mainType ?? data.main_type;
  if (!types.has(main_type)) throw new ValidationError('Choose a valid main animal type.');
  const rawTypes = data.animalTypes ?? data.animal_types;
  if (!Array.isArray(rawTypes) || rawTypes.length < 1 || rawTypes.length > 5 || rawTypes.some(type => !types.has(type))) {
    throw new ValidationError('Choose between 1 and 5 valid animal types.');
  }
  const animal_types = [...new Set(rawTypes)];
  if (!animal_types.includes(main_type)) throw new ValidationError('Main animal type must be included in animal types.');
  const scores = Object.fromEntries(scoreFields.map(field => [field, nullableNumber(data[field], field, 0, 25, true)]));
  const latitude = nullableNumber(data.mapDot?.lat ?? data.latitude, 'Latitude', -90, 90);
  const longitude = nullableNumber(data.mapDot?.lng ?? data.longitude, 'Longitude', -180, 180);
  if ((latitude === null) !== (longitude === null)) throw new ValidationError('Provide both latitude and longitude, or leave both blank.');
  return {
    name, contact_name, email, website, phone, location, region,
    photo: validatePhoto(data.photo),
    scored: scoreFields.some(field => scores[field] !== null),
    main_type, animal_types, ...scores, latitude, longitude,
  };
}

export function validateReview(input) {
  const data = object(input);
  const shelter_id = data.shelterId ?? data.shelter_id;
  if (typeof shelter_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shelter_id)) {
    throw new ValidationError('Choose a valid shelter.');
  }
  const reviewer_name = text(data.name ?? data.reviewer_name, 'Reviewer name', 2, 40);
  const comment = text(data.comment, 'Review', 2, 500);
  if (!Number.isInteger(data.rating) || data.rating < 1 || data.rating > 5) throw new ValidationError('Rating must be an integer between 1 and 5.');
  return { shelter_id, reviewer_name, rating: data.rating, comment };
}
