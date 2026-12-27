// Explicit opt-in. Only the local ES and Redis instances are supported.
process.env.TEST_SEARCH_SERVICES='1';
await import('./database.test.js');
