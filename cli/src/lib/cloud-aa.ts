import {
	type AaAppActionSpec,
	type Client,
	deployAaApp,
	executeAaAppAction,
	quoteAaOperation,
	waitForAaOperation,
	withApprovalRetry,
} from "@phala/cloud";

export function assertNoConflictingSigningFlags(options: {
	useCloudAa?: boolean;
	privateKey?: string;
}): void {
	if (options.useCloudAa && options.privateKey) {
		throw new Error(
			"Cannot use --use-cloud-aa together with --private-key. Choose one signing mode.",
		);
	}
}

export function assertWithinMaxGasUsd(
	quote: { estimated_cost_usd: string; max_cost_usd: string },
	maxGasUsd?: number,
): void {
	if (maxGasUsd === undefined) {
		return;
	}
	if (!Number.isFinite(maxGasUsd) || maxGasUsd < 0) {
		throw new Error("--max-gas-usd must be a non-negative number.");
	}
	const quotedMax = Number(quote.max_cost_usd);
	if (!Number.isFinite(quotedMax)) {
		throw new Error(
			`Invalid max_cost_usd returned by quote: ${quote.max_cost_usd}`,
		);
	}
	if (quotedMax > maxGasUsd) {
		throw new Error(
			`Quoted max gas cost ($${quote.max_cost_usd} USD) exceeds --max-gas-usd ($${maxGasUsd.toFixed(2)} USD).`,
		);
	}
}

export async function deployAppViaCloudAa(
	// biome-ignore lint/suspicious/noExplicitAny: Client generic parameter varies by caller
	client: Client<any>,
	params: {
		chainId: number;
		kmsSlug: string;
		deviceId: string;
		composeHash: string;
		maxGasUsd?: number;
		onProgress?: (msg: string) => void;
		stderr?: NodeJS.WriteStream;
	},
): Promise<{
	opId: string;
	appId: string;
	appAuthAddress: string;
	deployer: string;
	transactionHash: string;
}> {
	params.onProgress?.("Quoting Cloud AA app deployment gas...");
	const quote = await quoteAaOperation(client, {
		kind: "deploy_app",
		chain_id: params.chainId,
		kms_slug: params.kmsSlug,
		device_id: params.deviceId,
		compose_hash: params.composeHash,
	});
	assertWithinMaxGasUsd(quote, params.maxGasUsd);

	params.onProgress?.(
		`Submitting Cloud AA deploy (estimated $${quote.estimated_cost_usd} USD, max $${quote.max_cost_usd} USD)...`,
	);
	const submitted = await withApprovalRetry(
		client,
		({ approvalId }) =>
			deployAaApp(client, {
				chain_id: params.chainId,
				kms_slug: params.kmsSlug,
				device_id: params.deviceId,
				compose_hash: params.composeHash,
				approvalId,
			}),
		{
			onApprovalRequired: (info) => {
				params.stderr?.write(
					`Approval required before Cloud AA execution: ${info.approval_url}\n`,
				);
			},
		},
	);

	params.onProgress?.(
		`Waiting for Cloud AA UserOperation ${submitted.op_id} to settle on-chain...`,
	);
	const settled = await waitForAaOperation(client, { op_id: submitted.op_id });
	if (!settled.app_id || !settled.tx_hash) {
		throw new Error(
			`Cloud AA operation ${submitted.op_id} settled without app_id or tx_hash.`,
		);
	}

	return {
		opId: settled.op_id,
		appId: settled.app_id,
		appAuthAddress: settled.app_id,
		deployer: settled.account_address,
		transactionHash: settled.tx_hash,
	};
}

export async function executeAppActionViaCloudAa(
	// biome-ignore lint/suspicious/noExplicitAny: Client generic parameter varies by caller
	client: Client<any>,
	params: {
		appId: string;
		spec: AaAppActionSpec;
		maxGasUsd?: number;
		stderr?: NodeJS.WriteStream;
	},
): Promise<{
	opId: string;
	transactionHash: string;
	accountAddress: string;
}> {
	const quote = await quoteAaOperation(client, {
		kind: "app_action",
		app_id: params.appId,
		spec: params.spec,
	});
	assertWithinMaxGasUsd(quote, params.maxGasUsd);

	const submitted = await withApprovalRetry(
		client,
		({ approvalId }) =>
			executeAaAppAction(client, {
				app_id: params.appId,
				spec: params.spec,
				approvalId,
			}),
		{
			onApprovalRequired: (info) => {
				params.stderr?.write(
					`Approval required before Cloud AA execution: ${info.approval_url}\n`,
				);
			},
		},
	);

	const settled = await waitForAaOperation(client, { op_id: submitted.op_id });
	if (!settled.tx_hash) {
		throw new Error(
			`Cloud AA operation ${submitted.op_id} settled without tx_hash.`,
		);
	}

	return {
		opId: settled.op_id,
		transactionHash: settled.tx_hash,
		accountAddress: settled.account_address,
	};
}
