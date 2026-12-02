import { createServer, type IncomingMessage, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { APPROVAL_HEADER, createClient } from "./index";
import { ApprovalRequiredError, ResourceError } from "./utils/errors";

interface Seen {
  method: string;
  url: string;
  body: string;
  headers: IncomingMessage["headers"];
}

const approvalBody = {
  error_code: "ERR-06-019",
  message: "This operation needs a human's approval before it can run",
  details: [
    { field: "approval_id", value: "apr_123" },
    { field: "approval_url", value: "https://cloud.example.test/approvals/apr_123" },
    { field: "poll_url", value: "/api/v1/approvals/apr_123/status" },
    { field: "expires_at", value: "2026-12-03T10:10:00+00:00" },
  ],
};

let server: Server;
let baseURL: string;
let seen: Seen[] = [];
let respond: (request: Seen) => { status: number; body?: unknown };

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk.toString();
    const record = { method: request.method ?? "", url: request.url ?? "", body, headers: request.headers };
    seen.push(record);
    const { status, body: payload } = respond(record);
    response.statusCode = status;
    if (payload !== undefined) {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(payload));
    } else {
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing server address");
  baseURL = `http://127.0.0.1:${address.port}/api/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
});

beforeEach(() => {
  seen = [];
  respond = () => ({ status: 200, body: {} });
});

function client() {
  return createClient({ apiKey: "phak_secret", baseURL, version: "2026-11-11" });
}

async function catchError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail");
}

describe("ApprovalRequiredError", () => {
  it("is raised for a 428 with the approval error code", async () => {
    respond = () => ({ status: 428, body: approvalBody });

    const error = await catchError(() => client().delete("/cvms/abc"));

    expect(error).toBeInstanceOf(ApprovalRequiredError);
    const approval = error as ApprovalRequiredError;
    expect(approval).toBeInstanceOf(ResourceError);
    expect(approval.status).toBe(428);
    expect(approval.errorCode).toBe("ERR-06-019");
    expect(approval.approvalId).toBe("apr_123");
    expect(approval.approvalUrl).toBe("https://cloud.example.test/approvals/apr_123");
    expect(approval.pollUrl).toBe("/api/v1/approvals/apr_123/status");
    expect(approval.expiresAt).toBe("2026-12-03T10:10:00+00:00");
  });

  it("is not raised for the step-up 428, which carries another code", async () => {
    respond = () => ({
      status: 428,
      body: { error_code: "ERR-06-018", message: "Two-factor step-up required", details: [] },
    });

    const error = await catchError(() => client().post("/cvms/abc/stop"));

    expect(error).not.toBeInstanceOf(ApprovalRequiredError);
    expect((error as { status?: number }).status).toBe(428);
  });

  it("is not raised for a legacy step-up 428 without an error code", async () => {
    respond = () => ({ status: 428, body: { detail: { requires_2fa: true } } });

    const error = await catchError(() => client().post("/cvms/abc/stop"));

    expect(error).not.toBeInstanceOf(ApprovalRequiredError);
  });

  it("is not raised when the approval fields are missing", async () => {
    respond = () => ({
      status: 428,
      body: { ...approvalBody, details: [{ field: "approval_id", value: "apr_123" }] },
    });

    const error = await catchError(() => client().post("/cvms/abc/stop"));

    expect(error).not.toBeInstanceOf(ApprovalRequiredError);
    expect(error).toBeInstanceOf(ResourceError);
  });

  it("keeps no credential in the request it holds for sending again", async () => {
    respond = () => ({ status: 428, body: approvalBody });

    const error = (await catchError(() => client().post("/cvms/abc/stop"))) as ApprovalRequiredError;

    const headers = Object.keys(error.sentRequest?.headers ?? {}).map((name) => name.toLowerCase());
    expect(headers).not.toContain("x-api-key");
    expect(headers).not.toContain("authorization");
    expect(JSON.stringify(error.sentRequest)).not.toContain("phak_secret");
  });
});

describe("Client.resendWithApproval", () => {
  it("sends the same method, URL, headers and body bytes with the approval header", async () => {
    const rawBody = '{ "encrypted_env":"0xabc",   "env_keys":["A","B"] }';
    respond = (request) =>
      request.headers[APPROVAL_HEADER.toLowerCase()]
        ? { status: 200, body: { ok: true } }
        : { status: 428, body: approvalBody };
    const api = client();

    const error = (await catchError(() =>
      api.patch("/cvms/abc/envs?dry=1", rawBody, { headers: { "X-Compose-Hash": "0xfeed" } }),
    )) as ApprovalRequiredError;
    const result = await api.resendWithApproval(error);

    expect(result).toEqual({ ok: true });
    expect(seen).toHaveLength(2);
    const [first, second] = seen as [Seen, Seen];
    expect(second.method).toBe(first.method);
    expect(second.url).toBe(first.url);
    expect(second.body).toBe(rawBody);
    expect(second.body).toBe(first.body);
    expect(second.headers["x-compose-hash"]).toBe("0xfeed");
    expect(second.headers["x-api-key"]).toBe("phak_secret");
    expect(second.headers[APPROVAL_HEADER.toLowerCase()]).toBe("apr_123");
    expect(first.headers[APPROVAL_HEADER.toLowerCase()]).toBeUndefined();
  });

  it("sends a body-less request again without a body", async () => {
    respond = (request) =>
      request.headers[APPROVAL_HEADER.toLowerCase()]
        ? { status: 204 }
        : { status: 428, body: approvalBody };
    const api = client();

    const error = (await catchError(() => api.delete("/cvms/abc"))) as ApprovalRequiredError;
    await api.resendWithApproval(error);

    expect(seen.map((request) => [request.method, request.body])).toEqual([
      ["DELETE", ""],
      ["DELETE", ""],
    ]);
  });

  it("does not retry a 409 and surfaces it as an error", async () => {
    respond = (request) =>
      request.headers[APPROVAL_HEADER.toLowerCase()]
        ? {
            status: 409,
            body: {
              error_code: "ERR-06-022",
              message: "This approval was already used by an earlier request",
              details: [{ field: "first_request_id", value: "req_1" }],
            },
          }
        : { status: 428, body: approvalBody };
    const api = client();

    // GET is the method ofetch retries on 409 by default, so this fails if the retry returns.
    const error = (await catchError(() => api.get("/cvms/abc/secrets"))) as ApprovalRequiredError;
    const failure = (await catchError(() => api.resendWithApproval(error))) as ResourceError;

    expect(failure.status).toBe(409);
    expect(failure.errorCode).toBe("ERR-06-022");
    expect(seen).toHaveLength(2);
  });

  it("refuses to send to another API endpoint", async () => {
    respond = () => ({ status: 428, body: approvalBody });
    const error = (await catchError(() => client().delete("/cvms/abc"))) as ApprovalRequiredError;
    const other = createClient({ apiKey: "phak_other", baseURL: "http://127.0.0.1:1/api/v1" });

    await expect(other.resendWithApproval(error)).rejects.toThrow(/different API endpoint/);
    expect(seen).toHaveLength(1);
  });
});

describe("getCredential", () => {
  it("returns the scopes of the credential with their modes", async () => {
    respond = () => ({
      status: 200,
      body: {
        kind: "api_key",
        workspace_id: "ws_1",
        principal: { type: "member", id: "usr_1", name: "agent-owner" },
        credential_id: "tok_1",
        name: "agent",
        scope_mode: "scoped",
        scopes: [
          { scope: "cvms:read", mode: "allow" },
          { scope: "cvms_delete:write", mode: "approve" },
        ],
        app_access: { mode: "all" },
        expires_at: null,
        admin: false,
      },
    });

    const credential = await client().getCredential();

    expect(seen[0]?.url).toBe("/api/v1/auth/credential");
    expect(credential.scope_mode).toBe("scoped");
    expect(credential.scopes).toEqual([
      { scope: "cvms:read", mode: "allow" },
      { scope: "cvms_delete:write", mode: "approve" },
    ]);
  });

  it("accepts a legacy key with no scope entries", async () => {
    respond = () => ({
      status: 200,
      body: {
        kind: "api_key",
        workspace_id: "ws_1",
        principal: { type: "member", id: "usr_1", name: "owner" },
        scope_mode: "legacy",
        scopes: [],
      },
    });

    const credential = await client().getCredential();

    expect(credential.scope_mode).toBe("legacy");
    expect(credential.scopes).toEqual([]);
  });
});

describe("getApprovalStatus", () => {
  it.each(["pending", "approved", "denied", "expired", "consumed"] as const)(
    "reads the %s status",
    async (status) => {
      respond = () => ({
        status: 200,
        body: { id: "apr_123", status, expires_at: "2026-12-03T10:10:00Z" },
      });

      const result = await client().getApprovalStatus({ id: "apr_123" });

      expect(seen[0]?.url).toBe("/api/v1/approvals/apr_123/status");
      expect(result.status).toBe(status);
    },
  );

  it("rejects a status it does not know", async () => {
    respond = () => ({
      status: 200,
      body: { id: "apr_123", status: "unknown", expires_at: "2026-12-03T10:10:00Z" },
    });

    await expect(client().getApprovalStatus({ id: "apr_123" })).rejects.toThrow();
  });
});
