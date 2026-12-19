// Preloaded into the local `next dev` the capture boots (never into the real Hub).
// The throwaway database (Prisma's local Postgres) takes one connection at a time, and screens like the
// Dashboard run their queries side by side, so they fail with "Server has closed the connection".
// Capping node-postgres's pool at one connection lines the queries up instead.
const Module = require('module')

const load = Module._load
let OneConnectionPool = null
Module._load = function (request, ...rest) {
  const loaded = load.call(this, request, ...rest)
  if (request !== 'pg-pool') return loaded
  OneConnectionPool ??= class extends loaded {
    constructor(options = {}, Client) {
      super({ ...options, max: 1, idleTimeoutMillis: 1000 }, Client)
    }
  }
  return OneConnectionPool
}
