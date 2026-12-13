import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import axios from "axios";

const contract = JSON.parse(
  await fs.readFile(new URL("./fixtures/dispatch-v1.json", import.meta.url)),
);
const fixtureToken = "synthetic-token";
const number = "12025550123";

test("HTTP dispatch routes implement the Home Assistant fixture contract", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dispatch-test-"));
  const privateKey = path.join(temp, "fixture.pem");
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await fs.writeFile(
    privateKey,
    pair.privateKey.export({ type: "pkcs8", format: "pem" }),
    { mode: 0o600 },
  );
  t.after(() => fs.rm(temp, { recursive: true, force: true }));

  for (const name of Object.keys(process.env)) {
    if (/^(VONAGE_|VOICE_|VALIDATE_VONAGE_|HA_|OUTBOUND_)/u.test(name)) {
      delete process.env[name];
    }
  }
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  Object.assign(process.env, {
    PORT: String(port),
    LOG_LEVEL: "error",
    BASE_URL: "http://127.0.0.1",
    VONAGE_API_KEY: "synthetic-account",
    VONAGE_APPLICATION_ID: "synthetic-application",
    VONAGE_FROM_NUMBER: "12025550100",
    VONAGE_PRIVATE_KEY_PATH: privateKey,
    VONAGE_SIGNATURE_SECRET: "synthetic-signature",
    INTERNAL_API_TOKEN: fixtureToken,
    VOICE_WAIT_FOR_RESULT: "true",
    OUTBOUND_CALL_RATE_LIMIT_MAX_REQUESTS: "10",
  });

  const providerRequests = [];
  const create = axios.create.bind(axios);
  t.mock.method(axios, "create", (options) =>
    create({
      ...options,
      adapter: async (request) => {
        const payload = JSON.parse(request.data);
        assert.equal(request.method, "post");
        assert.match(request.headers.Authorization, /^Bearer /u);
        providerRequests.push(request.url);
        if (request.url === "https://api.nexmo.com/v1/messages") {
          if (payload.text === "synthetic rejection") {
            throw Object.assign(new Error("synthetic private data"), {
              response: { status: 401, data: { detail: "private fixture" } },
            });
          }
          return {
            data: { message_uuid: contract.smsAccepted.content.message_uuid },
          };
        }
        assert.equal(request.url, "https://api.nexmo.com/v1/calls");
        switch (payload.ncco[0].text) {
          case "synthetic malformed":
            return {
              data: { conversation_uuid: contract.voiceAccepted.content.uuid },
            };
          case "synthetic timeout":
            throw Object.assign(new Error("synthetic private data"), {
              code: "ECONNABORTED",
            });
          default:
            return {
              data: {
                uuid: contract.voiceAccepted.content.uuid,
                status: "started",
              },
            };
        }
      },
    }),
  );

  const { server } = await import("../src/server.js");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  if (!server.listening) {
    await once(server, "listening");
  }
  const base = `http://127.0.0.1:${server.address().port}`;

  async function post(endpoint, data, token = fixtureToken) {
    const response = await fetch(`${base}/api/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-token": token },
      body: JSON.stringify({ to: number, text: "synthetic alert", ...data }),
      signal: AbortSignal.timeout(3000),
    });
    return { status: response.status, content: await response.json() };
  }

  assert.equal((await post("call", {}, "wrong-token")).status, 401);
  assert.equal(providerRequests.length, 0);
  const responses = await Promise.all([
    post("send-sms", {}),
    post("call", { waitForResult: false }),
    post("send-sms", { text: "synthetic rejection" }),
    post("call", { text: "synthetic malformed", waitForResult: false }),
    post("call", { text: "synthetic timeout", waitForResult: false }),
    post("call", { timeoutSeconds: 1 }),
  ]);
  assert.deepEqual(responses, Object.values(contract));
  assert.equal(providerRequests.length, 6);
});
