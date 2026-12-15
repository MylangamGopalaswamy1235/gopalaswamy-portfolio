const path = require("path");
const { loadEnv } = require("../lib/env");
const { handleChatApi } = require("../lib/apiHandlers");

loadEnv(path.join(__dirname, "..", ".env"));

module.exports = async function handler(req, res) {
  return handleChatApi(req, res);
};
