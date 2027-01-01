import { afterEach, expect, it, vi } from "vitest";
import updates from "../../test-vectors/cvm_updates.json";
import { createClient } from "./index";

const { id, resources, visibility, gpu, accepted, approval, confirmation, unchanged } = updates;
const baseURL = "https://example.test/api/v1";

function createTestClient(fetch: typeof globalThis.fetch) {
  vi.stubGlobal("fetch", fetch);
  return createClient({ baseURL, apiKey: "test-key" });
}

function setup(...responses: Response[]) {
  const seen: unknown[] = [];
  const client = createTestClient(async (input, init) => {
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
  return { client, seen };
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

it("posts the VM UUIDs to the batch status route outside /cvms", async () => {
  const { client, seen } = setup(Response.json({}));
  const vmUuids = ["uuid-1", "uuid-2"];
  await client.getCvmStatusBatch({ vmUuids });
  expect(seen).toEqual([
    expect.objectContaining({
      method: "POST",
      url: `${baseURL}/status/batch`,
      body: { vm_uuids: vmUuids },
    }),
  ]);
});

it("sends top-level arrays as JSON through raw and typed request methods", async () => {
  const requests: Request[] = [];
  const client = createTestClient(async (input, init) => {
    requests.push(new Request(input, init));
    return new Response(null, { status: 204 });
  });
  const rows: readonly { id: number; enabled: boolean }[] = [{ id: 1, enabled: false }];
  await client.requestFull("/batch", { method: "POST", body: [1, 2, 3] });
  await client.post("/batch", rows);
  await client.put("/batch", []);
  await client.patch("/batch", rows);
  expect(requests.map((request) => request.method)).toEqual(["POST", "POST", "PUT", "PATCH"]);
  for (const request of requests) {
    expect(request.headers.get("Content-Type")).toMatch(/^application\/json\b/);
  }
  expect(await Promise.all(requests.map((request) => request.json()))).toEqual([
    [1, 2, 3],
    rows,
    [],
    rows,
  ]);
});

it("lets Fetch encode multipart boundaries for POST, PUT and PATCH", async () => {
  const uploads: Array<{ contentType: string | null; request: Request }> = [];
  const client = createTestClient(async (input, init) => {
    uploads.push({
      contentType: new Headers(init?.headers).get("Content-Type"),
      request: new Request(input, init),
    });
    return new Response(null, { status: 204 });
  });
  const form = new FormData();
  form.append("name", "example");
  const bytes = new Uint8Array([0, 255, 1, 2]);
  form.append("file", new Blob([bytes]), "upload.bin");
  await client.post("/upload", form);
  await client.put("/upload", form);
  await client.patch("/upload", form);

  expect(uploads.map(({ request }) => request.method)).toEqual(["POST", "PUT", "PATCH"]);
  for (const { contentType, request } of uploads) {
    expect(contentType).toBeNull();
    expect(request.headers.get("Content-Type")).toMatch(/^multipart\/form-data; boundary=.+/);
    const decoded = await request.formData();
    expect(decoded.get("name")).toBe("example");
    const file = decoded.get("file");
    if (!(file instanceof Blob)) throw new Error("Expected an uploaded file");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  }
});

it.each([
  { input: { update_env_vars: true }, expected: { update_env_vars: true } },
  { input: { update_env_vars: false }, expected: { update_env_vars: false } },
  { input: { update_env_vars: null }, expected: {} },
  { input: {}, expected: {} },
])("serializes the compose commit environment flag for $input", async ({ input, expected }) => {
  const { client, seen } = setup(Response.json(accepted, { status: 202 }));
  const body = { compose_hash: "abcd1234", encrypted_env: "deadbeef", env_keys: ["APP_ENV"] };
  await client.commitCvmComposeFileUpdate({ id, ...body, ...input });
  expect(seen).toEqual([patch({ ...body, ...expected }, "/compose_file")]);
});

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
