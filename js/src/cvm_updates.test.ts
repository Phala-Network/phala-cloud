import { afterEach, expect, it, vi } from "vitest";
import updates from "../../test-vectors/cvm_updates.json";
import { createClient } from "./index";

const { id, resources, visibility, gpu, accepted, approval, confirmation, unchanged } = updates;
const baseURL = "https://example.test/api/v1";

function setup(...responses: Response[]) {
  const seen: unknown[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const response = responses.shift();
    if (!response) throw new Error(`Unexpected request: ${request.url}`);
    seen.push({
      method: request.method,
      url: request.url,
      body: request.headers.get("Content-Type")?.startsWith("text/")
        ? await request.text()
        : await request.json(),
      version: request.headers.get("X-Phala-Version"),
      prepare: request.headers.get("X-Prepare-Only"),
      compose: request.headers.get("X-Compose-Hash"),
      transaction: request.headers.get("X-Transaction-Hash"),
    });
    return response;
  });
  return { client: createClient({ baseURL, apiKey: "test-key" }), seen };
}

function patch(body: object | string, suffix = "") {
  return {
    method: "PATCH",
    url: `${baseURL}/cvms/${id}${suffix}`,
    body,
    version: updates.version,
    prepare: null,
    compose: null,
    transaction: null,
  };
}

afterEach(() => vi.unstubAllGlobals());

it("sends the same unified PATCH through the resource and visibility helpers and patchCvm", async () => {
  const { client, seen } = setup(
    ...Array.from({ length: 5 }, () => Response.json(accepted, { status: 202 })),
  );
  expect(await client.updateCvmResources({ id, ...resources, allow_restart: true })).toEqual(
    accepted,
  );
  expect(await client.updateCvmVisibility({ id, ...visibility })).toEqual(accepted);
  for (const body of [resources, visibility, gpu]) {
    expect(await client.patchCvm({ id, ...body })).toMatchObject({
      requiresOnChainHash: false,
      correlationId: accepted.correlation_id,
    });
  }
  expect(seen).toEqual(
    [resources, visibility, resources, visibility, gpu].map((body) => patch(body)),
  );
});

it("carries the HTTP 465 hash into confirmation without leaking headers to the next PATCH", async () => {
  const { client, seen } = setup(
    Response.json(approval, { status: 465 }),
    Response.json(accepted, { status: 202 }),
    Response.json(unchanged),
  );
  const prepared = await client.patchCvm({ id, ...visibility, prepareOnly: true });
  expect(prepared).toMatchObject({
    requiresOnChainHash: true,
    commitToken: "commit-1",
    kmsInfo: { kms_contract_address: "0x1234" },
  });
  if (!prepared.requiresOnChainHash) throw new Error("Expected a compose hash");
  const confirmed = await client.confirmCvmPatch({
    id,
    composeHash: prepared.composeHash,
    transactionHash: confirmation["X-Transaction-Hash"],
  });
  expect(confirmed.correlationId).toBe(accepted.correlation_id);
  expect(await client.patchCvm({ id, ...visibility })).toMatchObject({
    requiresOnChainHash: false,
    correlationId: "",
    status: unchanged.status,
    message: unchanged.message,
  });
  expect(seen).toEqual([
    { ...patch(visibility), prepare: "true" },
    {
      ...patch({}),
      compose: confirmation["X-Compose-Hash"],
      transaction: confirmation["X-Transaction-Hash"],
    },
    patch(visibility),
  ]);
});

it("reads the same approval fields from wrapped 465 responses on text update endpoints", async () => {
  const wrapped = () => Response.json({ detail: approval }, { status: 465 });
  const { client, seen } = setup(wrapped(), wrapped());
  const expected = {
    status: "precondition_required",
    compose_hash: confirmation["X-Compose-Hash"],
    app_id: "app-1",
    device_id: "device-1",
    kms_info: { kms_contract_address: "0x1234" },
  };
  expect(
    await client.updateDockerCompose({ id, docker_compose_file: "services: {}" }),
  ).toMatchObject(expected);
  expect(await client.updatePreLaunchScript({ id, pre_launch_script: "true" })).toMatchObject(
    expected,
  );
  expect(seen).toEqual([
    patch("services: {}", "/docker-compose"),
    patch("true", "/pre-launch-script"),
  ]);
});
