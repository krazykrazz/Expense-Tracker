/**
 * Set a temporary password when the current one is forgotten:
 *
 *   docker exec expense-tracker node scripts/resetPassword.js     (Docker)
 *   node scripts/resetPassword.js                                 (from backend/, without Docker)
 *
 * Deliberately a command and not a page in the app: being able to run it proves access to the server, which already
 * includes the database. The app can keep running; it picks up the new password at the next sign-in.
 */
// Only the password should be printed, not the startup messages
process.env.LOG_LEVEL = 'error';

const authService = require('../services/authService');
const { closeDatabase } = require('../database/db');

async function main() {
  const temporaryPassword = await authService.resetPassword();
  // The point of the command. `docker exec` shows this only to the person running it; it does not reach the app's log
  console.log(`Temporary password: ${temporaryPassword}`);
  console.log('Sign in with it, then choose your own in Settings. Every device has been signed out.');
  await closeDatabase();
}

main().catch((error) => {
  console.error(`Could not reset the password: ${error.message}`);
  process.exit(1);
});
