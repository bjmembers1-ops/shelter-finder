export class ApiError extends Error {
  constructor(status, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export const animalTypes = new Set(['dogs', 'cats', 'rabbits', 'birds', 'other']);
export const shelterRegions = new Set(['seoul', 'jeju']);
const own = (object, key) => Object.hasOwn(object, key);
const field = (object, camel, snake = camel) => own(object, camel) ? object[camel] : object[snake];

export function inferRegion(location) {
  if (typeof location !== 'string') return null;
  const seoul = /(?:^|[^a-z])seoul(?:$|[^a-z])|서울/iu.test(location);
  const jeju = /(?:^|[^a-z])(?:jeju|seogwipo)(?:$|[^a-z])|제주|서귀포/iu.test(location);
  return seoul === jeju ? null : seoul ? 'seoul' : 'jeju';
}

function validateRegion(input, location, allowLegacyRegion) {
  if (own(input, 'region')) {
    if (shelterRegions.has(input.region)) return input.region;
    if (input.region === null && allowLegacyRegion) return inferRegion(location);
    throw new ApiError(400, 'Region must be Seoul or Jeju.');
  }
  const inferred = inferRegion(location);
  if (inferred || allowLegacyRegion) return inferred;
  throw new ApiError(400, 'Choose Seoul or Jeju, or include the region in the location.');
}

function text(value, name, min, max) {
  if (typeof value !== 'string') throw new ApiError(400, `${name} is required.`);
  const result = value.trim().normalize('NFC');
  if (result.length < min || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result)) {
    throw new ApiError(400, `${name} must contain ${min} to ${max} characters.`);
  }
  return result;
}

export function validateEmail(value) {
  const result = text(value, 'Email', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(result)) throw new ApiError(400, 'Enter a valid email address.');
  return result;
}

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 200) {
    throw new ApiError(400, 'Password must contain 12 to 200 characters.');
  }
  return value;
}

function optionalUrl(value) {
  if (value == null || value === '') return null;
  const result = text(value, 'Website', 1, 500);
  let url;
  try { url = new URL(result); } catch { throw new ApiError(400, 'Website must be a valid http or https URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new ApiError(400, 'Website must be a valid http or https URL.');
  }
  return result;
}

function validatePhoto(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 1_025_000) throw new ApiError(400, 'Photo must be 750 KB or smaller.');
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(value);
  if (!match || match[2].length % 4 !== 0) throw new ApiError(400, 'Photo must be a PNG, JPEG, or WebP image.');
  const bytes = Buffer.from(match[2], 'base64');
  const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (bytes.length > 750 * 1024 || !({ png, jpeg, webp })[match[1]]) {
    throw new ApiError(400, 'Photo must be a PNG, JPEG, or WebP image of 750 KB or smaller.');
  }
  return value;
}

function coordinate(value, name, limit) {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new ApiError(400, `${name} must be between ${-limit} and ${limit}.`);
  }
  return value;
}

export function validateShelter(input, { allowLegacyRegion = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'Enter shelter details.');
  const name = text(input.name, 'Shelter name', 2, 120);
  const contact_name = text(field(input, 'contactName', 'contact_name'), 'Contact name', 2, 120);
  const email = validateEmail(input.email);
  const phone = text(input.phone, 'Phone number', 7, 40);
  const digitCount = phone.replace(/\D/gu, '').length;
  if (digitCount < 7 || digitCount > 20) throw new ApiError(400, 'Phone number must contain 7 to 20 digits.');
  const location = text(input.location, 'Location', 4, 300);
  const region = validateRegion(input, location, allowLegacyRegion);
  const main_type = field(input, 'mainType', 'main_type');
  const types = field(input, 'animalTypes', 'animal_types');
  if (!animalTypes.has(main_type) || !Array.isArray(types) || !types.length || types.length > 5 ||
    types.some(type => !animalTypes.has(type)) || new Set(types).size !== types.length || !types.includes(main_type)) {
    throw new ApiError(400, 'Choose 1 to 5 animal types, including the main animal type.');
  }
  const latitude = coordinate(input.mapDot?.lat ?? input.latitude, 'Latitude', 90);
  const longitude = coordinate(input.mapDot?.lng ?? input.longitude, 'Longitude', 180);
  if ((latitude === null) !== (longitude === null)) throw new ApiError(400, 'Enter both latitude and longitude, or leave both blank.');
  const scores = {};
  for (const key of ['animals', 'workers', 'food', 'space']) {
    const value = input[key];
    if (value == null || value === '') scores[key] = null;
    else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 25) scores[key] = value;
    else throw new ApiError(400, 'Each priority score must be a whole number from 0 to 25.');
  }
  return {
    name, contact_name, email, website: optionalUrl(input.website), phone, location, region,
    photo: validatePhoto(input.photo), main_type, animal_types: [...types], ...scores,
    scored: Object.values(scores).some(value => value !== null), latitude, longitude,
    name_key: name.toLowerCase(), location_key: location.toLowerCase()
  };
}

export function validateId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new ApiError(400, 'Invalid record ID.');
  }
  return value;
}

export function validateReview(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'Enter review details.');
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new ApiError(400, 'Choose a rating from 1 to 5.');
  return {
    shelter_id: validateId(input.shelterId), reviewer_name: text(input.name, 'Reviewer name', 2, 40),
    rating: input.rating, comment: text(input.comment, 'Review', 2, 500)
  };
}
