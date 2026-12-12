const { errorHandler } = require('../middleware/errorHandler');

/**
 * Calls an Express handler the way the router does: an error it passes to `next` (as `asyncHandler` does) is answered
 * by the real errorHandler, so a test with a mock `res` sees the status and body the client would get.
 */
async function runHandler(handler, req, res) {
  await handler(req, res, (err) => {
    if (err) errorHandler(err, req, res, () => {});
  });
}

module.exports = { runHandler };
