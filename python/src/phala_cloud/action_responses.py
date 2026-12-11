from __future__ import annotations

from typing import Literal

from pydantic import Field

from .models.apps import AppRevisionDetailResponse as AppRevisionDetailResponse
from .models.apps import AppRevisionsResponse as AppRevisionsResponse
from .models.auth import CurrentUserV20251028, CurrentUserV20260121
from .models.base import CloudModel
from .models.cvms import (
    Certificate,
    CvmInfoDetailV20261111,
    PaginatedCvmInfosV20251028,
    PaginatedCvmInfosV20260121,
    PaginatedCvmInfosV20260522,
    TcbInfo,
)


class GenericObject(CloudModel):
    pass


class WorkspaceResponse(CloudModel):
    id: str
    name: str
    slug: str | None = None
    avatar_url: str | None = None
    description: str | None = None
    tier: str | None = None
    role: str | None = None
    is_default: bool | None = None
    created_at: str | None = None
    confidential_models_enabled: bool | None = None
    # Billing lifecycle state. A suspended workspace has its CVMs stopped until
    # it pays what it owes or is topped up. An abandoned one is closed and
    # read-only until what it owes is paid.
    billing_status: str = "active"
    # When the workspace was suspended. None unless billing_status is suspended.
    suspended_at: str | None = None
    viewer: GenericObject | None = None


class ListWorkspacesResponse(CloudModel):
    data: list[WorkspaceResponse] = Field(default_factory=list)
    pagination: GenericObject | None = None


class InstanceTypesAllResponse(CloudModel):
    result: list[GenericObject] = Field(default_factory=list)


class InstanceTypesFamilyResponse(CloudModel):
    items: list[GenericObject] = Field(default_factory=list)
    total: int | None = None
    family: str | None = None


GpuRentalPlan = Literal["on_demand", "commitment"]


class GpuRentalLaunchOptions(CloudModel):
    sku_price_id: str | None = None
    plan: GpuRentalPlan | None = None
    commitment_days: int | None = Field(default=None, gt=0)
    auto_renew: bool = True
    requested_start_time: str | None = None


class GpuRentalQuote(CloudModel):
    is_rental_order: Literal[True]
    sku_price_id: str
    region: str | None = None
    plan: GpuRentalPlan
    commitment_days: int | None = None
    hourly_rate: str
    provisioning_fee: str
    included_disk_gb: int | None = Field(default=None, ge=0)
    prepaid_usage: str
    upfront_charge: str
    available_balance: str
    shortfall: str


class CreatedGpuRentalOrder(CloudModel):
    order_id: str
    status: Literal["pending"]
    deployment_name: str
    requested_start_time: str | None = None
    upfront_charge: str
    provisioning_fee: str
    launch_token: str | None = None


class GpuRentalPaymentBreakdown(CloudModel):
    provisioning_fee: str
    prepaid_usage: str


class GpuRentalPaymentRequired(CloudModel):
    error_code: Literal["ERR-04-402"]
    message: str
    stage_id: str
    payment_url: str
    poll_url: str
    expires_at: str
    amount: str
    currency: Literal["USD"]
    breakdown: GpuRentalPaymentBreakdown


class GpuRentalStageStatus(CloudModel):
    status: Literal[
        "staged",
        "pending",
        "provisioning",
        "active",
        "teardown",
        "completed",
        "expired",
        "cancelled",
    ]
    order_id: str | None = None


class ProvisionCvmResponse(CloudModel):
    app_id: str | None = None
    app_env_encrypt_pubkey: str | None = None
    compose_hash: str
    # One-time commit token for the same-path two-phase create. Present when the
    # backend supports token commit on POST /cvms; absent against older backends.
    token: str | None = None
    gpu_rental_quote: GpuRentalQuote | None = None
    kms_info: GenericObject | None = None
    fmspc: str | None = None
    device_id: str | None = None
    os_image_hash: str | None = None
    instance_type: str | None = None
    node_id: int | None = None
    # Deprecated: identifies a KMS node, not the on-chain KMS contract.
    # Use kms_contract_id instead.
    kms_id: str | None = None
    kms_contract_id: str | None = None


class ProvisionCvmComposeFileUpdateResult(CloudModel):
    app_id: str | None = None
    device_id: str | None = None
    compose_hash: str
    kms_info: GenericObject | None = None
    compose_hash_registered: bool = False
    # True when the submitted compose matched the deployed one, meaning the
    # commit step is a no-op and can be skipped.
    compose_unchanged: bool = False


class PreLaunchScriptUpgradeStatus(CloudModel):
    """Whether a CVM runs an unmodified official pre-launch script.

    can_upgrade is the one flag callers act on: it is true only when the CVM is
    on an official script that is not the latest one.
    """

    current_hash: str | None = None
    latest_official_hash: str
    is_official: bool
    is_latest: bool
    can_upgrade: bool


class CommitCvmProvisionResponseBase(CloudModel):
    name: str
    status: str
    # Launch token this create stored on a new app (launch_token or
    # generate_launch_token). Returned only here, once.
    launch_token: str | None = None
    finality_wait: GenericObject | None = None


class CommitCvmProvisionResponseV20260121(CommitCvmProvisionResponseBase):
    id: int


class CommitCvmProvisionResponseV20260522(CommitCvmProvisionResponseBase):
    id: str


CommitCvmProvisionResponse = CommitCvmProvisionResponseV20260522


class ComposeHashPreconditionResponse(CloudModel):
    status: str = "precondition_required"
    message: str
    compose_hash: str
    app_id: str
    device_id: str
    kms_info: GenericObject | None = None


class InProgressResponse(CloudModel):
    status: str = "in_progress"
    message: str | None = None
    correlation_id: str | None = None


class CvmStateResponse(CloudModel):
    id: str | None = None
    instance_id: str | None = None
    name: str | None = None
    status: str


class AppFilterOptionsResponse(CloudModel):
    statuses: list[str] = Field(default_factory=list)
    image_versions: list[str] = Field(default_factory=list)
    instance_types: list[str] = Field(default_factory=list)
    kms_slugs: list[str] = Field(default_factory=list)
    kms_types: list[str] = Field(default_factory=list)
    regions: list[str] = Field(default_factory=list)
    nodes: list[str] = Field(default_factory=list)


class SshKeyResponse(CloudModel):
    id: str
    name: str
    public_key: str


class ImportGithubProfileResponse(CloudModel):
    github_username: str
    keys_added: int
    keys_skipped: int
    errors: list[str] = Field(default_factory=list)


class SyncGithubSshKeysResponse(CloudModel):
    synced_count: int
    keys_added: int
    keys_updated: int
    keys_removed: int
    errors: list[str] = Field(default_factory=list)


class AppEnvPubkeyResponse(CloudModel):
    public_key: str
    signature: str


class NextAppIdsResponse(CloudModel):
    app_ids: list[GenericObject] = Field(default_factory=list)


class WorkspaceNodesResponse(CloudModel):
    items: list[GenericObject] = Field(default_factory=list)
    total: int | None = None
    page: int | None = None
    page_size: int | None = None
    pages: int | None = None


class WorkspaceQuotasResponse(CloudModel):
    team_slug: str | None = None
    tier: str | None = None
    quotas: GenericObject | None = None
    reserved_nodes: GenericObject | None = None
    reserved_gpu: GenericObject | None = None
    as_of: str | None = None


class CvmInfoResponseBase(CloudModel):
    name: str | None = None
    status: str | None = None


class CvmInfoResponseV20260121(CvmInfoResponseBase):
    id: int | None = None


class CvmInfoResponseV20260522(CvmInfoResponseBase):
    id: str | None = None


CvmInfoResponseV20261111 = CvmInfoDetailV20261111


CvmInfoResponse = CvmInfoResponseV20260522


class ComposeFileResponse(CloudModel):
    docker_compose_file: str | None = None


class CvmActionResponseBase(CloudModel):
    name: str | None = None
    status: str | None = None


class CvmActionResponseV20260121(CvmActionResponseBase):
    id: int | None = None


class CvmActionResponseV20260522(CvmActionResponseBase):
    id: str | None = None


CvmActionResponse = CvmActionResponseV20260522


class CvmStatsResponse(CloudModel):
    is_online: bool | None = None
    status: str | None = None


class CvmNetworkResponse(CloudModel):
    is_online: bool | None = None


class CvmContainersResponse(CloudModel):
    is_online: bool | None = None


class CvmAttestationResponse(CloudModel):
    is_online: bool | None = None


class CvmUserConfigResponse(CloudModel):
    hostname: str | None = None
    ssh_authorized_keys: list[str] = Field(default_factory=list)
    default_gateway_domain: str | None = None


class CvmAnnotationsResponse(CloudModel):
    """Host-side key/value metadata the node's VMM stores for a CVM.

    Not passed to the guest, not measured and not part of the compose hash, so
    attestation does not cover it.
    """

    annotations: dict[str, str]


class AppLaunchTokenResponse(CloudModel):
    # The issued launch token. Returned only here, once.
    launch_token: str
    # Value for compose requirements.launch_token_hash of every CVM of the app.
    launch_token_hash: str


class AppLaunchTokenCvmStatus(CloudModel):
    vm_uuid: str
    name: str | None = None
    # Whether the stored compose carries a hash; None when it could not be read.
    requires_token: bool | None = None
    # Whether the CVM is already where the change is going.
    at_target: bool
    has_staged_change: bool
    # The hash the CVM's stored compose carries; None when it carries none.
    launch_token_hash: str | None = None
    # The hash the draft leaves the CVM with; None when the draft removes the hash.
    staged_launch_token_hash: str | None = None


class AppLaunchTokenStatusResponse(CloudModel):
    # "off": no CVM carries a hash; "on": every CVM carries the same one; "changing": otherwise.
    state: Literal["off", "on", "changing"]
    # Where the CVMs are going: to target_hash ("token") or to no hash ("none"); None when idle.
    change_target: Literal["token", "none"] | None = None
    # Hash of the token the change moves to. Never the token.
    target_hash: str | None = None
    cvm_total: int
    cvm_applied: int
    cvms: list[AppLaunchTokenCvmStatus]


class StagedAppLaunchTokenCvm(CloudModel):
    vm_uuid: str
    name: str | None = None
    # "staged": added to the draft; "preview": dry run; "skipped": already at the target.
    status: Literal["staged", "preview", "skipped", "error"]
    current_compose_hash: str | None = None
    preview_compose_hash: str | None = None
    # The compose hash changes on a contract-owned KMS, so applying needs on-chain registration.
    needs_onchain_registration: bool | None = None
    # Unified diff of the CVM's effective compose for this change; None when skipped or on error.
    diff: str | None = None
    error_code: str | None = None
    error_message: str | None = None


class StageAppLaunchTokenResponse(CloudModel):
    # The hash staged; None when removing the hash.
    target_hash: str | None = None
    dry_run: bool
    cvms: list[StagedAppLaunchTokenCvm]


class CvmInitScript(CloudModel):
    # Name of an init script provided by Phala Cloud. Any string, so new names still parse.
    slug: str
    # The CVM's current compose runs this script.
    selected: bool
    # The caller may select this script for this CVM's compose and OS image.
    selectable: bool
    # Why the script is not selectable; None when it is.
    reason: str | None = None


class CvmInitScriptsResponse(CloudModel):
    # Every init script Phala Cloud provides, in the order it runs them.
    items: list[CvmInitScript]
    # True when the CVM also runs init scripts set by Phala Cloud support;
    # changing the selection replaces them.
    has_custom_scripts: bool = False


class ManagedInitScript(CloudModel):
    # Name of an init script provided by Phala Cloud. Any string, so new names still parse.
    name: str
    version: str
    script: str
    # sha256 hex of script.
    hash: str
    request_field: str
    min_os_version: str


class ManagedInitScriptsResponse(CloudModel):
    items: list[ManagedInitScript]


class RefreshInstanceIdResponseBase(CloudModel):
    identifier: str
    status: str
    old_instance_id: str | None = None
    new_instance_id: str | None = None
    source: str
    verified_with_gateway: bool
    reason: str | None = None


class RefreshInstanceIdResponseV20260121(RefreshInstanceIdResponseBase):
    cvm_id: int | None = None


class RefreshInstanceIdResponseV20260522(RefreshInstanceIdResponseBase):
    cvm_id: str | None = None


RefreshInstanceIdResponse = RefreshInstanceIdResponseV20260522


class RefreshInstanceIdsResponseBase(CloudModel):
    total: int
    scanned: int
    updated: int
    unchanged: int
    skipped: int
    conflicts: int
    errors: int


class RefreshInstanceIdsResponseV20260121(RefreshInstanceIdsResponseBase):
    items: list[RefreshInstanceIdResponseV20260121] = Field(default_factory=list)


class RefreshInstanceIdsResponseV20260522(RefreshInstanceIdsResponseBase):
    items: list[RefreshInstanceIdResponseV20260522] = Field(default_factory=list)


RefreshInstanceIdsResponse = RefreshInstanceIdsResponseV20260522


# AppRevisionsResponse and AppRevisionDetailResponse are imported from models.apps


class AppAttestationKmsInfo(CloudModel):
    contract_address: str
    chain_id: int | None = None
    policy_chain_id: int | None = None
    policy_contract_address: str | None = None
    version: str
    url: str
    gateway_app_id: str | None = None
    gateway_app_url: str
    kms_type: str


class AppAttestationInstance(CloudModel):
    vm_uuid: str | None = None
    name: str | None = None
    instance_id: str | None = None
    status: str | None = None
    image_version: str | None = None
    quote: str | None = None
    ppid: str | None = None
    ppid_sha256: str | None = None
    device_id: str | None = None
    fmspc: str | None = None
    tee_tcb_svn: str | None = None
    mr_config_id: str | None = None
    cpusvn: str | None = None
    pcesvn: int | None = None
    tcb_info: TcbInfo | None = None
    app_certificates: list[Certificate] | None = None
    compose_file: str | None = None
    eventlog: list[GenericObject] = Field(default_factory=list)
    error: str | None = None


class AppAttestationResponse(CloudModel):
    app_id: str | None = None
    contract_address: str | None = None
    kms_info: AppAttestationKmsInfo | None = None
    instances: list[AppAttestationInstance] = Field(default_factory=list)
    kms_guest_agent_info: GenericObject | None = None
    gateway_guest_agent_info: GenericObject | None = None
    qemu_version: str | None = None


CurrentUserResponse = CurrentUserV20260121 | CurrentUserV20251028
PaginatedCvmListResponse = (
    PaginatedCvmInfosV20260522 | PaginatedCvmInfosV20260121 | PaginatedCvmInfosV20251028
)
