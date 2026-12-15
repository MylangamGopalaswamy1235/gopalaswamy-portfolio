const path = require("path");
const { loadEnv } = require("../lib/env");
const { handleResumeApi } = require("../lib/apiHandlers");

loadEnv(path.join(__dirname, "..", ".env"));

module.exports = async function handler(req, res) {
  return handleResumeApi(req, res);
};
