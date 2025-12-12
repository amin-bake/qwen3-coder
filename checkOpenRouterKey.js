const https = require("https");

const apiKey =
  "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";
const options = {
  hostname: "openrouter.ai",
  path: "/api/v1/key",
  method: "GET",
  headers: {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  },
};

const req = https.request(options, (res) => {
  let data = "";
  res.on("data", (chunk) => {
    data += chunk;
  });
  res.on("end", () => {
    console.log("Status:", res.statusCode);
    console.log("Response:", data);
  });
});

req.on("error", (e) => {
  console.error("Error:", e);
});

req.end();
