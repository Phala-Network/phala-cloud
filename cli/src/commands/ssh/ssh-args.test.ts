import { describe, expect, test } from "bun:test";
import { splitPassThroughArgs } from "./index";

describe("blocked options", () => {
	test("should allow empty and unrelated options", () => {
		for (const args of [
			[],
			["-L", "8080:localhost:80"],
			["-i", "~/.ssh/key"],
			["-D", "1080", "-N"],
			["-o", "StrictHostKeyChecking=no"],
			["-o", "ServerAliveInterval=60"],
			["-o", "ProxyJump=host"],
			["-o", "ProxyUseFdpass=yes"],
			["-OProxyCommand=check"],
			["-i/path/toProxyCommand"],
		]) {
			expect(splitPassThroughArgs(args).blockedOption).toBeUndefined();
		}
	});

	test("should block ProxyCommand in separate, attached, and clustered forms", () => {
		for (const args of [
			["-o", "ProxyCommand=evil"],
			["-o", "proxycommand=evil"],
			["-o", "PROXYCOMMAND=evil"],
			["-oProxyCommand=evil"],
			["-voProxyCommand=evil"],
			["-vo", "ProxyCommand=evil"],
			["-L", "8080:localhost:80", "-o", "ProxyCommand=evil", "-N"],
		]) {
			expect(splitPassThroughArgs(args).blockedOption).toBe("-o ProxyCommand");
		}
	});
});

describe("splitPassThroughArgs", () => {
	test("should return empty arrays for empty input", () => {
		const result = splitPassThroughArgs([]);
		expect(result.options).toEqual([]);
		expect(result.command).toEqual([]);
	});

	test("should handle only options (no command)", () => {
		const result = splitPassThroughArgs(["-L", "8080:localhost:80", "-N"]);
		expect(result.options).toEqual(["-L", "8080:localhost:80", "-N"]);
		expect(result.command).toEqual([]);
	});

	test("should handle only command (no options)", () => {
		const result = splitPassThroughArgs(["ls", "-la", "/app"]);
		expect(result.options).toEqual([]);
		expect(result.command).toEqual(["ls", "-la", "/app"]);
	});

	test("should split options and command", () => {
		const result = splitPassThroughArgs([
			"-L",
			"8080:localhost:80",
			"ls",
			"-la",
		]);
		expect(result.options).toEqual(["-L", "8080:localhost:80"]);
		expect(result.command).toEqual(["ls", "-la"]);
	});

	test("should handle -i with separate argument", () => {
		const result = splitPassThroughArgs(["-i", "~/.ssh/key", "whoami"]);
		expect(result.options).toEqual(["-i", "~/.ssh/key"]);
		expect(result.command).toEqual(["whoami"]);
	});

	test("should handle combined short option with value", () => {
		// -L8080:localhost:80 (no space)
		const result = splitPassThroughArgs(["-L8080:localhost:80", "ls"]);
		expect(result.options).toEqual(["-L8080:localhost:80"]);
		expect(result.command).toEqual(["ls"]);
	});

	test("should parse consuming options in short flag clusters", () => {
		expect(splitPassThroughArgs(["-vi/path/to/key", "echo", "-i"])).toEqual({
			options: ["-vi/path/to/key"],
			command: ["echo", "-i"],
			identities: ["/path/to/key"],
			requiredValueError: undefined,
		});
		expect(splitPassThroughArgs(["-vvi", "/path/to/key"])).toMatchObject({
			options: ["-vvi", "/path/to/key"],
			identities: ["/path/to/key"],
		});
		expect(
			splitPassThroughArgs(["-voIdentityFile=/path/to/key", "echo"]),
		).toMatchObject({
			options: ["-voIdentityFile=/path/to/key"],
			command: ["echo"],
			identities: ["/path/to/key"],
		});
		expect(splitPassThroughArgs(["-vi"])).toMatchObject({
			identities: [],
			requiredValueError: "SSH option -i requires a private-key path.",
		});
		expect(
			splitPassThroughArgs(["-OIdentityFile=/not-an-identity"]),
		).toMatchObject({
			identities: [],
		});
	});

	test("should handle -o with separate argument", () => {
		const result = splitPassThroughArgs([
			"-o",
			"ServerAliveInterval=60",
			"echo",
			"hello",
		]);
		expect(result.options).toEqual(["-o", "ServerAliveInterval=60"]);
		expect(result.command).toEqual(["echo", "hello"]);
	});

	test("should handle multiple options before command", () => {
		const result = splitPassThroughArgs([
			"-i",
			"~/.ssh/key",
			"-L",
			"8080:localhost:80",
			"-D",
			"1080",
			"-N",
			"-v",
			"cat",
			"/etc/hostname",
		]);
		expect(result.options).toEqual([
			"-i",
			"~/.ssh/key",
			"-L",
			"8080:localhost:80",
			"-D",
			"1080",
			"-N",
			"-v",
		]);
		expect(result.command).toEqual(["cat", "/etc/hostname"]);
	});

	test("should handle boolean flags (no argument)", () => {
		const result = splitPassThroughArgs(["-N", "-v", "-C", "ls"]);
		expect(result.options).toEqual(["-N", "-v", "-C"]);
		expect(result.command).toEqual(["ls"]);
	});

	test("should treat everything after first non-option as command", () => {
		// Even if command args look like options
		const result = splitPassThroughArgs(["ls", "-la", "-h"]);
		expect(result.options).toEqual([]);
		expect(result.command).toEqual(["ls", "-la", "-h"]);
	});

	test("should handle complex real-world example", () => {
		const result = splitPassThroughArgs([
			"-i",
			"~/.ssh/mykey",
			"-L",
			"3000:localhost:3000",
			"-o",
			"ServerAliveInterval=60",
			"-v",
			"bash",
			"-c",
			"echo hello && ls -la",
		]);
		expect(result.options).toEqual([
			"-i",
			"~/.ssh/mykey",
			"-L",
			"3000:localhost:3000",
			"-o",
			"ServerAliveInterval=60",
			"-v",
		]);
		expect(result.command).toEqual(["bash", "-c", "echo hello && ls -la"]);
	});
});
