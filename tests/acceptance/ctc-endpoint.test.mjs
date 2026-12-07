import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  configuredEndpoint,
  endpointAgent,
} from "/opt/storyteller/endpoint.mjs";
test("configured DNS reconnect resolves and connects to the checked answers", async () => {
  const server = createServer((req, res) => {
    res.setHeader("Connection", "close");
    res.end(req.socket.localAddress);
  });
  server.listen(0, "0.0.0.0");
  await once(server, "listening");
  const url = configuredEndpoint("http://inference:" + server.address().port);
  let count = 0;
  const agent = endpointAgent(url, (_host, _options, callback) =>
    callback(null, [
      { address: ++count === 1 ? "127.0.0.1" : "127.0.0.2", family: 4 },
    ]),
  );
  try {
    assert.equal(
      await (await fetch(url, { dispatcher: agent })).text(),
      "127.0.0.1",
    );
    assert.equal(
      await (await fetch(url, { dispatcher: agent })).text(),
      "127.0.0.2",
    );
    assert.equal(count, 2);
  } finally {
    await agent.close();
    server.close();
    await once(server, "close");
  }
});
test("DNS refuses metadata, multicast and mixed unsafe answers", async () => {
  for (const address of [
    "169.254.169.254",
    "224.0.0.1",
    "0.0.0.0",
    "fe80::1",
    "ff02::1",
  ]) {
    const url = configuredEndpoint("http://inference:8765");
    const agent = endpointAgent(url, (_h, _o, cb) =>
      cb(null, [
        { address: "127.0.0.1", family: 4 },
        { address, family: address.includes(":") ? 6 : 4 },
      ]),
    );
    try {
      await assert.rejects(fetch(url, { dispatcher: agent }));
    } finally {
      await agent.close();
    }
  }
  for (const url of [
    "file:///etc/passwd",
    "http://secret@inference:8765",
    "http://inference:8765/path",
    "http://inference:8765/?query=secret",
  ])
    assert.throws(() => configuredEndpoint(url));
});
