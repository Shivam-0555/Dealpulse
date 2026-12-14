
const axios = require("axios");

const getKippsClient = () => {
  if (!process.env.KIPPS_BASE_URL) {
    throw new Error("KIPPS_BASE_URL is required");
  }
  if (!process.env.KIPPS_API_KEY) {
    throw new Error("KIPPS_API_KEY is required");
  }

  return axios.create({
    baseURL: process.env.KIPPS_BASE_URL,
    headers: {
      Authorization: `Api-Key ${process.env.KIPPS_API_KEY}`,
      "Content-Type": "application/json",
    },
    timeout: Number(process.env.KIPPS_TIMEOUT_MS) || 10000,
  });
};

const testKippsConnection = async () => {
  const kippsAPI = getKippsClient();
  const response = await kippsAPI.get("/tenant/credential-test/");
  return response.data;
};

const kippsAPI = {
  get: (...args) => getKippsClient().get(...args),
  post: (...args) => getKippsClient().post(...args),
}

module.exports = {
  kippsAPI,
  testKippsConnection,
};
