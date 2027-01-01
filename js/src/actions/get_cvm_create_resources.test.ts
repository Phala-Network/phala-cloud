import { assert, describe, expect, it, vi, beforeEach } from "vitest";
import type { z } from "zod";
import { createClient, type Client } from "../client";
import {
	CvmCreateResourceGraphV20260121Schema,
	getCvmCreateResources,
	safeGetCvmCreateResources,
	type CvmCreateResourceGraphSchema,
} from "./get_cvm_create_resources";

const mockResourceGraph: z.input<typeof CvmCreateResourceGraphSchema> = {
	tier: "free",
	capacity: {
		max_instances: 16,
		max_vcpu: 16,
		max_memory: 32768,
		max_disk: 640,
	},
	nodes: [
		{
			node: "usw5",
			teepod_id: 11,
			teepod_id_hashid: "teepod_test11",
			node_id_hashid: "node_test42",
			name: "public-node",
			listed: true,
			resource_score: 1,
			remaining_vcpu: 8,
			remaining_memory: 16384,
			remaining_cvm_slots: 4,
			images: [
				{
					name: "dstack-0.5.0",
					is_dev: false,
					version: [0, 5, 0],
					os_image_hash: "0ximage",
				},
			],
			kms_list: ["kms-base"],
		},
	],
	kms_nodes: [
		{
			id: "kms_201",
			slug: "kms-base",
			url: "https://kms-base.example.com",
			version: "0.5.0",
			kms_type: "BASE",
			chain_id: 8453,
			kms_contract_id: "kc_301",
			kms_contract_address: "0xbase",
			gateway_app_id: "0xgateway",
			supported_os_images: ["dstack-0.5.0"],
		},
		{
			id: "kms-eth",
			slug: "kms-eth",
			url: "https://kms-eth.example.com",
			version: "0.5.0",
			kms_type: "ETHEREUM",
			chain_id: 1,
			kms_contract_id: "kc_302",
			kms_contract_address: "0xeth",
			gateway_app_id: null,
			supported_os_images: [],
		},
	],
	node_kms_relations: [
		{
			teepod_id: 11,
			kms_id: "kms_201",
			kms_type: "BASE",
			kms_contract_id: "kc_301",
			kms_contract_address: "0xbase",
			supported_os_images: ["dstack-0.5.0"],
		},
	],
	gateway_nodes: [
		{
			id: "gn_401",
			teepod_id: 11,
			kms_contract_id: "kc_301",
			rpc_url: "https://gateway.example.com/rpc",
			domain_suffix: "example.app",
			enabled: true,
		},
	],
	instance_types: [
		{
			id: "tdx.small",
			name: "TDX Small",
			vcpu: 2,
			memory_mb: 4096,
			default_disk_size_gb: 40,
			requires_gpu: false,
			requires_gpu_count: 0,
			requires_gpu_product_id: null,
			family: "cpu",
			display_order: 1,
		},
	],
	gpu_availability: {
		has_reserved_gpus: false,
		reserved_gpu_count: 0,
		has_public_gpus: true,
		public_gpu_count: 1,
		available_by_product: [
			{
				product_id: "10de:2335",
				display_name: "H200 SXM 141GB",
				count: 1,
				max_placeable_count: 1,
			},
		],
	},
};

describe("getCvmCreateResources", () => {
	let mockClient: Client<"2026-05-22">;

	beforeEach(() => {
		vi.clearAllMocks();
		mockClient = createClient({ apiKey: "test", version: "2026-05-22" });
	});

	it("calls the CVM create resource graph endpoint", async () => {
		vi.spyOn(mockClient, "get").mockResolvedValueOnce(mockResourceGraph);

		const result = await getCvmCreateResources(mockClient);

		expect(mockClient.get).toHaveBeenCalledWith(
			"/teepods/cvm-create-resources",
		);
		assert.isDefined(result.kms_nodes[0]);
		assert.isDefined(result.gateway_nodes[0]);
		expect(result.kms_nodes[0].kms_contract_id).toBe("kc_301");
		expect(result.gateway_nodes[0].domain_suffix).toBe("example.app");
		expect(result.gpu_availability.available_by_product).toEqual([
			{
				product_id: "10de:2335",
				display_name: "H200 SXM 141GB",
				count: 1,
				max_placeable_count: 1,
			},
		]);
	});

	it("parses latest hashid resource IDs", async () => {
		vi.spyOn(mockClient, "get").mockResolvedValueOnce(mockResourceGraph);

		const result = await getCvmCreateResources(mockClient);

		expect(result.kms_nodes.map((kms) => kms.id)).toEqual(["kms_201", "kms-eth"]);
		expect(result.kms_nodes.map((kms) => kms.kms_contract_id)).toEqual([
			"kc_301",
			"kc_302",
		]);
	});

	it("keeps 2026-01-21 schema compatible with numeric resource IDs", () => {
		const oldPayload = {
			...mockResourceGraph,
			kms_nodes: [{ ...mockResourceGraph.kms_nodes[0], id: 201, kms_contract_id: 301 }],
			node_kms_relations: [
				{ ...mockResourceGraph.node_kms_relations[0], kms_id: 201, kms_contract_id: 301 },
			],
			gateway_nodes: [
				{ ...mockResourceGraph.gateway_nodes[0], id: 401, kms_contract_id: 301 },
			],
		};

		expect(CvmCreateResourceGraphV20260121Schema.safeParse(oldPayload).success).toBe(true);
	});

	it("returns SafeResult on success", async () => {
		vi.spyOn(mockClient, "get").mockResolvedValueOnce(mockResourceGraph);

		const result = await safeGetCvmCreateResources(mockClient);

		expect(result.success).toBe(true);
		if (result.success) {
			assert.isDefined(result.data.instance_types[0]);
			expect(result.data.instance_types[0].id).toBe("tdx.small");
		}
	});
});
