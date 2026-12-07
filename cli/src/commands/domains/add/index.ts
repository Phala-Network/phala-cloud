import { createAppDomain } from "@phala/cloud";
import { defineCommand } from "@/src/core/define-command";
import type { CommandContext } from "@/src/core/types";
import { getClient } from "@/src/lib/client";
import {
	failDomainError,
	normalizeDomain,
	recordsOfType,
	renderExpectedRecords,
	resolveAppId,
} from "../shared";
import {
	domainsAddCommandMeta,
	domainsAddCommandSchema,
	type DomainsAddCommandInput,
} from "./command";

async function runDomainsAddCommand(
	input: DomainsAddCommandInput,
	context: CommandContext,
): Promise<number> {
	try {
		const client = await getClient(context);
		const appId = await resolveAppId(client, input, context);
		const domain = normalizeDomain(input.domain);
		const created = await createAppDomain(client, {
			appId,
			domain,
			port: input.port,
		});

		if (input.json) {
			context.success(created);
			return 0;
		}

		const write = (text: string) => context.stdout.write(text);
		write(`Added ${created.domain} (port ${created.port}) to app ${appId}.\n`);
		const txt = recordsOfType(created.expected_records, "txt");
		const cname = recordsOfType(created.expected_records, "cname");
		if (txt.length > 0) {
			write("\nPublish the TXT record first:\n");
			write(renderExpectedRecords(txt));
			write(
				"\nAdd the TXT record before the CNAME. If this domain gets traffic first, some networks cache the failed lookup. That cache lasts up to the zone's negative-cache time, often 30 to 60 minutes. HTTPS can fail until the cache expires.\n",
			);
			write("\nNext:\n");
			write("  1. Publish the TXT record.\n");
			write(`  2. Run: phala domains verify ${created.domain}\n`);
			write("  3. Then publish the CNAME:\n");
			write(renderExpectedRecords(cname));
		} else {
			write("\nPublish these DNS records at your DNS provider:\n");
			write(renderExpectedRecords(created.expected_records));
			write(
				`\nOnce the records are live, run: phala domains verify ${created.domain}\n`,
			);
		}
		if (created.sync.warnings.length > 0) {
			write("\nWarnings:\n");
			for (const warning of created.sync.warnings) {
				write(
					`  - ${typeof warning === "string" ? warning : JSON.stringify(warning)}\n`,
				);
			}
		}
		return 0;
	} catch (error) {
		return failDomainError(
			context,
			error,
			"Add domain",
			Boolean((input as { debug?: boolean }).debug),
		);
	}
}

export const domainsAddCommand = defineCommand({
	path: ["domains", "add"],
	meta: domainsAddCommandMeta,
	schema: domainsAddCommandSchema,
	handler: runDomainsAddCommand,
});

export default domainsAddCommand;
