// Vercel's function entry point. It has to be plain JS under `api/` because the
// platform compiles this file itself, outside the Nest build - so all it does is
// hand the request to the already-compiled app in `dist/`.
const { bootstrapServerless } = require('../dist/serverless.js');

module.exports = async function handler(req, res) {
  const app = await bootstrapServerless();
  return app(req, res);
};
