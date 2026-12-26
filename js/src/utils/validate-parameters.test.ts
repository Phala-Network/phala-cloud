import { assert, describe, it, expect } from "vitest";
import { z } from "zod";
import { validateActionParameters, safeValidateActionParameters } from "./validate-parameters";

const invalidSchemas = [
  { schema: "invalid", received: "string" },
  { schema: 123, received: "number" },
  { schema: {}, received: "object" },
  { schema: null, received: "object" },
];

function invalidParameters(schema: unknown) {
  const parameters: NonNullable<Parameters<typeof validateActionParameters>[0]> = {};
  // A JavaScript caller can merge untyped options into the parameters.
  Object.assign(parameters, { schema });
  expect(parameters.schema).toBe(schema);
  return parameters;
}

describe("validateActionParameters", () => {
  it("should not throw for valid schema", () => {
    const schema = z.object({ id: z.string() });
    expect(() => validateActionParameters({ schema })).not.toThrow();
  });

  it("should not throw for false schema", () => {
    expect(() => validateActionParameters({ schema: false })).not.toThrow();
  });

  it("should not throw for undefined schema", () => {
    expect(() => validateActionParameters()).not.toThrow();
    expect(() => validateActionParameters({})).not.toThrow();
    expect(() => validateActionParameters({ schema: undefined })).not.toThrow();
  });

  it.each(invalidSchemas)("should throw for invalid schema $schema", ({ schema }) => {
    const parameters = invalidParameters(schema);
    expect(() => validateActionParameters(parameters)).toThrow("Invalid schema");
  });
});

describe("safeValidateActionParameters", () => {
  it("should return undefined for valid schema", () => {
    const schema = z.object({ id: z.string() });
    const result = safeValidateActionParameters({ schema });
    expect(result).toBeUndefined();
  });

  it("should return undefined for false schema", () => {
    const result = safeValidateActionParameters({ schema: false });
    expect(result).toBeUndefined();
  });

  it("should return undefined for undefined schema", () => {
    expect(safeValidateActionParameters()).toBeUndefined();
    expect(safeValidateActionParameters({})).toBeUndefined();
    expect(safeValidateActionParameters({ schema: undefined })).toBeUndefined();
  });

  it.each(invalidSchemas)("should return error for invalid schema $schema", ({ schema, received }) => {
    const result = safeValidateActionParameters(invalidParameters(schema));

    assert(result?.success === false);
    expect(result.error.message).toBe("Invalid schema: must be a Zod schema object, false, or undefined");
    assert("issues" in result.error);
    const [issue] = result.error.issues;
    assert(issue && "received" in issue);
    expect(issue.code).toBe("invalid_type");
    expect(issue.received).toBe(received);
  });

  it("should handle different schema types correctly", () => {
    // Valid Zod schemas
    const stringSchema = z.string();
    const objectSchema = z.object({ name: z.string() });
    const arraySchema = z.array(z.number());
    
    expect(safeValidateActionParameters({ schema: stringSchema })).toBeUndefined();
    expect(safeValidateActionParameters({ schema: objectSchema })).toBeUndefined();
    expect(safeValidateActionParameters({ schema: arraySchema })).toBeUndefined();
  });
});
