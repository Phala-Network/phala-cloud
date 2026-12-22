import { z } from "zod";
import { cvmIdArgument } from "@/src/core/common-flags";
import type { CommandMeta } from "@/src/core/types";

export const sshKeysCertificateCommandMeta: CommandMeta = {
	name: "certificate",
	category: "manage",
	description: "Issue an SSH user certificate for a CVM",
	stability: "unstable",
	arguments: [cvmIdArgument],
	options: [
		{
			name: "key-file",
			description:
				"SSH private key to certify (default: the first local SSH identity)",
			type: "string",
			target: "keyFile",
		},
		{
			name: "output",
			description: "Certificate file (default: <key-file>-cert.pub)",
			type: "string",
			target: "output",
		},
	],
	examples: [
		{
			name: "Issue a certificate for the default identity",
			value: "phala ssh-keys certificate app_123",
		},
		{
			name: "Issue a certificate for a selected private key",
			value: "phala ssh-keys certificate app_123 --key-file ~/.ssh/work",
		},
	],
};

export const sshKeysCertificateCommandSchema = z.object({
	cvmId: z.string().optional(),
	keyFile: z.string().optional(),
	output: z.string().optional(),
});

export type SshKeysCertificateCommandInput = z.infer<
	typeof sshKeysCertificateCommandSchema
>;
