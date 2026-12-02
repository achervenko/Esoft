import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

export async function startSimulator(row) {
  const windows = [];
  const requestArrived = Promise.withResolvers();
  const resumeResponse = Promise.withResolvers();
  let responseOverride;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const start = Number(url.searchParams.get("start"));
    if (request.method !== "GET" || url.pathname !== "/ERP/hs/docs/sheets") {
      response.writeHead(400).end();
      return;
    }
    windows.push([
      url.searchParams.get("dateFrom"),
      url.searchParams.get("dateTo"),
    ]);
    requestArrived.resolve();
    await resumeResponse.promise;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify(
        responseOverride?.(start) ?? {
          Start_number: 1,
          Total_number: 1,
          data: [row],
        },
      ),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const client = {
    async getJson(path, signal) {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}/ERP/hs/docs/${path}`,
        { signal },
      );
      assert.equal(response.status, 200);
      return response.json();
    },
  };
  return {
    client,
    windows,
    requestArrived,
    resumeResponse,
    baseUrl: "http://127.0.0.1:" + server.address().port + "/ERP/hs/docs/",
    setResponse(override) {
      responseOverride = override;
    },
    useDocuments(data) {
      responseOverride = (start) => ({
        Start_number: start,
        Total_number: data.length,
        data,
      });
    },
    close() {
      return new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
