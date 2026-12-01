// In-memory record store for the mp server: one RecordsStore shared by every
// room in the process (module-level singleton). Deliberately NOT persisted to
// a file (player's call) — server-side records reset on restart.
// Node >= 22 loads the ESM src module via require(esm), same as room.js does
// with circuitgen.js.
'use strict';
const { RecordsStore } = require('../src/records.js');

module.exports = { sharedRecords: new RecordsStore() };
