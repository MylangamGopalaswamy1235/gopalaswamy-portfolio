const path = require("path");
const { loadEnv } = require("../lib/env");
const { handleDriveFileApi } = require("../lib/apiHandlers");

loadEnv(path.join(__dirname, "..", ".env"));

module.exports = async function handler(req, res) {
  return handleDriveFileApi(req, res);
};
