const peopleService = require('../services/peopleService');
const { asyncHandler } = require('../middleware/errorHandler');
const { fail } = require('../utils/httpError');

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate a person's body (name required, optional YYYY-MM-DD date of birth) and normalise it.
 * @throws {Error} 400 with the message the client shows
 */
function parsePersonBody(body) {
  const { name, dateOfBirth } = body;

  if (!name || name.trim() === '') {
    throw fail('Name is required and cannot be empty', 400);
  }

  if (dateOfBirth && dateOfBirth.trim() !== '') {
    if (!DATE_REGEX.test(dateOfBirth)) {
      throw fail('Date of birth must be in YYYY-MM-DD format', 400);
    }
    if (isNaN(new Date(dateOfBirth).getTime())) {
      throw fail('Invalid date of birth', 400);
    }
  }

  return {
    name: name.trim(),
    dateOfBirth: dateOfBirth && dateOfBirth.trim() !== '' ? dateOfBirth.trim() : null
  };
}

/**
 * The route's :id as a number.
 * @throws {Error} 400 when it isn't one
 */
function personIdOf(req) {
  const id = parseInt(req.params.id);
  if (isNaN(id)) {
    throw fail('Invalid person ID', 400);
  }
  return id;
}

const tabIdOf = (req) => req.headers['x-tab-id'] ?? null;

/**
 * Get all people
 * GET /api/people
 */
const getAllPeople = asyncHandler(async (req, res) => {
  const people = await peopleService.getAllPeople();
  res.status(200).json(people);
});

/**
 * Create a new person
 * POST /api/people
 * 409 when a person with that name exists (the service maps SQLite's UNIQUE error)
 */
const createPerson = asyncHandler(async (req, res) => {
  const { name, dateOfBirth } = parsePersonBody(req.body);
  const createdPerson = await peopleService.createPerson(name, dateOfBirth, tabIdOf(req));
  res.status(201).json(createdPerson);
});

/**
 * Update a person by ID
 * PUT /api/people/:id
 */
const updatePerson = asyncHandler(async (req, res) => {
  const id = personIdOf(req);
  const { name, dateOfBirth } = parsePersonBody(req.body);

  const updatedPerson = await peopleService.updatePerson(id, name, dateOfBirth, tabIdOf(req));
  if (!updatedPerson) {
    throw fail('Person not found', 404);
  }

  res.status(200).json(updatedPerson);
});

/**
 * Delete a person by ID
 * DELETE /api/people/:id
 * The service answers `{ success, message }` rather than throwing for a missing person.
 */
const deletePerson = asyncHandler(async (req, res) => {
  const id = personIdOf(req);

  const result = await peopleService.deletePerson(id, tabIdOf(req));
  if (!result.success) {
    if (result.message === 'Person not found') {
      throw fail('Person not found', 404);
    }
    throw new Error(result.message || 'Failed to delete person');
  }

  res.status(200).json({
    message: 'Person deleted successfully',
    warning: 'All associated medical expense assignments have been removed'
  });
});

module.exports = {
  getAllPeople,
  createPerson,
  updatePerson,
  deletePerson
};
