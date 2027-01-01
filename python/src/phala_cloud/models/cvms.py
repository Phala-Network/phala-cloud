from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    ValidationError,
    computed_field,
    field_validator,
    model_validator,
)

from .base import AliasModel, CloudModel, NodeSelectionRequest
from .kms import KmsInfo
from .nodes import DeviceIdEntry

BillingPeriod = Literal["skip", "hourly", "monthly"]
# Open string: known values are phala, ethereum, base, and legacy.
KmsType = str

SUPPORTED_CHAINS: dict[int, dict[str, Any]] = {
    1: {"id": 1, "name": "Ethereum", "network": "mainnet"},
    8453: {"id": 8453, "name": "Base", "network": "base"},
    31337: {"id": 31337, "name": "Anvil", "network": "anvil"},
}


class GetCvmListRequest(CloudModel):
    page: int | None = Field(default=None, ge=1)
    page_size: int | None = Field(default=None, ge=1)
    family: Literal["all", "cpu", "gpu"] | None = None
    instance_types: list[str] | None = None
    search: str | None = None
    status: list[str] | None = None
    base_image: str | None = None
    kms_slug: str | None = None
    kms_type: str | None = None
    node: str | None = None
    region: str | None = None

    @model_validator(mode="before")
    @classmethod
    def reject_removed_filters(cls, value: Any) -> Any:
        if isinstance(value, Mapping):
            removed_filters = {"user_id", "teepod_id", "node_id"}
            provided_filters = removed_filters.intersection(value)
            if provided_filters:
                names = ", ".join(sorted(provided_filters))
                raise ValueError(f"Unsupported CVM list filters: {names}")
        return value


InitScriptSlug = str
"""Name of an init script provided by Phala Cloud, such as ``docker_cleanup``.

Phala Cloud owns the list of names, the run order and the selection rules. The
SDK sends any name as is and the server rejects names it does not know; call
``get_cvm_init_scripts`` to see what a CVM can select.
"""


class ComposePortAttrs(BaseModel):
    """One guest port the gateway forwards; ``pp`` enables the PROXY protocol."""

    port: int
    pp: bool = False


class ComposePortPolicy(BaseModel):
    """Which guest ports the gateway forwards. ``restrict_mode`` with no ports locks all down."""

    ports: list[ComposePortAttrs] = Field(default_factory=list)
    restrict_mode: bool = False


class ComposeVerityVolume(BaseModel):
    """Read-only dm-verity volume pre-seeded into the CVM."""

    source: str
    target: str
    verity_root: str


class ComposeGpuPolicy(BaseModel):
    """Guest-enforced GPU policy (``requirements.gpu_policy``); needs a GPU instance type.

    The object is measured exactly as sent, so only the fields you set are
    sent: an explicit default (``attest_gpu=True``) and an unset field hash
    differently.
    """

    model_config = ConfigDict(extra="allow")

    # StrictBool: the API rejects non-boolean values, so "no" must not coerce to False.
    allow_debug: StrictBool | None = None
    allow_devtools: StrictBool | None = None
    allow_insecure_boot: StrictBool | None = None
    attest_gpu: StrictBool | None = None
    rego: str | None = None


class ComposeRequirementsPatch(BaseModel):
    """``requirements`` keys a PATCH may set; a sent None removes the key.

    ``gpu_policy`` is the one nested exception to merge-patch: an object
    replaces the stored policy as a whole, and None resets it to the default
    policy. The server rejects ``{}`` (send None instead), ``rego=None`` and an
    empty ``rego``, and a policy on a CVM without a GPU instance type.
    """

    model_config = ConfigDict(extra="allow")

    # Formats the data disk on every boot (OS 0.6.3+). Turning it on needs confirm_data_wipe.
    ephemeral_data_disk: bool | None = None
    # Replaces the whole policy; None resets to the default policy.
    gpu_policy: ComposeGpuPolicy | None = None
    health_check: bool | None = None
    health_status_file: str | None = None
    # Must be the hash of the app's launch token (see set_app_launch_token).
    launch_token_hash: str | None = None
    platforms: list[str] | None = None
    tdx_measure_acpi_tables: bool | None = None


class ComposePatch(BaseModel):
    """JSON Merge Patch of a CVM's app compose, sent as ``compose`` on PATCH /cvms/{id}.

    A set field sets the value, a field set to None removes the key, a field
    left unset is unchanged. ``requirements`` merges per key, and
    ``requirements=None`` removes every requirements key, ``gpu_policy``
    included. Only set fields
    are sent, so an explicit default and an unset key stay distinct (they hash
    differently).
    """

    model_config = ConfigDict(extra="allow")

    # Replaces the script of a bash-runner app. None is rejected for a bash app.
    bash_script: str | None = None
    secure_time: bool | None = None
    swap_size: str | None = None
    storage_discard: bool | None = None
    # Only with the nerdctl-compose runner.
    snapshotter: Literal["overlayfs", "stargz"] | None = None
    gateway_enabled: bool | None = None
    port_policy: ComposePortPolicy | None = None
    # 1 or 2. StrictInt, not Literal[1, 2]: a Literal accepts True as 1, and the
    # API rejects a boolean here.
    event_log_version: Annotated[StrictInt, Field(ge=1, le=2)] | None = None
    requirements: ComposeRequirementsPatch | None = None

    # Fixed when the CVM is created: the current value passes, any other is rejected.
    kms_enabled: bool | None = None
    key_provider: Literal["none", "kms", "local", "tpm"] | None = None
    key_provider_id: str | None = None
    local_key_provider_enabled: bool | None = None
    manifest_version: int | str | None = None
    no_instance_id: bool | None = None
    runner: str | None = None
    storage_fs: Literal["ext4", "zfs"] | None = None
    verity_volumes: list[ComposeVerityVolume] | None = None
    tproxy_enabled: bool | None = None
    features: list[str] | None = None


# 2026-01-21
class CvmResourceV20260121(CloudModel):
    instance_type: str | None = None
    vcpu: int | None = None
    memory_in_gb: float | None = None
    disk_in_gb: int | None = None
    gpus: int | None = None
    compute_billing_price: str | None = None
    billing_period: BillingPeriod | None = None


class CvmResourceV20261111(CvmResourceV20260121):
    memory_in_mb: int


class CvmGpuCcMode(CloudModel):
    expected: Literal["on", "devtools"]


class CvmGpuInfo(CloudModel):
    product_id: str | None
    gpus: int
    cc_mode: CvmGpuCcMode


class CvmGpuObserved(CloudModel):
    slot: str
    cc_mode: str


class CvmGpuStatus(CloudModel):
    observed: list[CvmGpuObserved] | None


class CvmHourlyRateV20260121(CloudModel):
    total: str | None = None
    compute: str | None = None
    disk: str | None = None


class CvmGpuRentalOrderInfoV20260121(CloudModel):
    order_id: str
    status: str
    pricing_plan: str | None = None
    commitment_days: int | None = None
    auto_renew: bool = False
    expires_at: str | None = None
    renewal_in_progress: bool = False
    renewal_next_attempt_at: str | None = None
    agreed_hourly_rate: str | None = None
    hourly_billing_start_time: str | None = None
    activated_at: str | None = None
    completed_at: str | None = None
    cancelled_at: str | None = None
    decoupled_at: str | None = None
    sku_code: str | None = None
    sku_display_name: str | None = None


class CvmOsInfoV20260121(CloudModel):
    name: str | None = None
    version: str | None = None
    is_dev: bool | None = None
    os_image_hash: str | None = None


class CvmAvailableOSImageVariant(CloudModel):
    name: str
    slug: str
    os_image_hash: str | None
    requires_gpu: bool
    supports_cpu: bool
    supports_gpu: bool
    is_current: bool
    enabled: bool


class CvmAvailableOSImage(CloudModel):
    version: tuple[int, int, int] | tuple[int, int, int, int]
    release: str
    published_at: str | None
    prod: CvmAvailableOSImageVariant | None
    dev: CvmAvailableOSImageVariant | None


class CvmKmsInfoV20260121(CloudModel):
    slug: str | None = None
    chain_id: int | None = None
    dstack_kms_address: str | None = None
    dstack_app_address: str | None = None
    deployer_address: str | None = None
    rpc_endpoint: str | None = None
    encrypted_env_pubkey: str | None = None
    k256_pubkey: str | None = None
    block_tag: str | None = None
    finality_eta_seconds: int | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def chain(self) -> dict[str, Any] | None:
        if self.chain_id is not None:
            return SUPPORTED_CHAINS.get(self.chain_id)
        return None


class CvmProgressInfoV20260121(CloudModel):
    target: str | None = None
    started_at: str | None = None
    correlation_id: str | None = None


class CvmGatewayInfoV20260121(CloudModel):
    base_domain: str | None = None
    cname: str | None = None


class CvmLogUrlsV20260121(CloudModel):
    """Log URLs for a CVM.

    Container log URLs are available only when public_logs is true and vm_uuid is present.
    Build a URL as {container_log_base}/{name}?{display}&{auth_query}.
    """

    serial: str | None = Field(
        default=None,
        description="Short-lived presigned URL for serial logs.",
    )
    stdout: str | None = Field(
        default=None,
        description="Short-lived presigned URL for stdout logs.",
    )
    stderr: str | None = Field(
        default=None,
        description="Short-lived presigned URL for stderr logs.",
    )
    container_log_base: str | None = Field(
        default=None,
        description=(
            "Container logs base URL without query parameters; available only when "
            "public_logs is true and vm_uuid is present."
        ),
    )
    auth_query: str | None = Field(
        default=None,
        description=(
            "Short-lived presigned authentication query for container log URLs; available only "
            "when public_logs is true and vm_uuid is present."
        ),
    )


class NodeRef(CloudModel):
    object_type: Literal["node"] = "node"
    id: int | None = None
    node_id: int | None = None
    name: str | None = None
    region: str | None = None
    device_id: str | None = None
    device_ids: list[DeviceIdEntry] = Field(default_factory=list)
    ppid: str | None = None
    status: str | None = None
    version: str | None = None


class UserRef(CloudModel):
    object_type: Literal["user"] = "user"
    id: str | None = None
    username: str | None = None
    avatar_url: str | None = None


class WorkspaceRef(CloudModel):
    object_type: Literal["workspace"] = "workspace"
    id: str
    name: str
    slug: str | None = None
    avatar_url: str | None = None


class CvmRef(CloudModel):
    object_type: Literal["cvm"] = "cvm"
    id: str | None = None
    name: str | None = None
    app_id: str | None = None
    vm_uuid: str | None = None


class CvmInfoV20260121(CloudModel):
    id: str
    name: str
    app_id: str | None = None
    vm_uuid: str | None = None
    instance_id: str | None = None
    resource: CvmResourceV20260121
    node_info: NodeRef | None = None
    os: CvmOsInfoV20260121 | None = None
    kms_type: KmsType | None = None
    kms_info: CvmKmsInfoV20260121 | None = None
    status: str
    in_progress: bool = False
    progress: CvmProgressInfoV20260121 | None = None
    compose_hash: str | None = None
    docker_compose_hash: str | None = None
    pre_launch_script_hash: str | None = None
    gateway: CvmGatewayInfoV20260121 | None = None
    logs: CvmLogUrlsV20260121 = Field(default_factory=CvmLogUrlsV20260121)
    services: list | None = Field(default_factory=list)
    endpoints: list | None = None
    public_logs: bool | None = None
    public_sysinfo: bool | None = None
    public_tcbinfo: bool | None = None
    gateway_enabled: bool | None = None
    secure_time: bool | None = None
    managed_env: bool = False
    listed: bool = False
    storage_fs: str | None = None
    workspace: WorkspaceRef | None = None
    creator: UserRef | None = None
    created_at: str | None = None
    deleted_at: str | None = None
    project_type: str | None = None
    updated_at: str | None = None
    app_url: str | None = None
    base_image: str | None = None
    features: list[str] | None = Field(default_factory=list)
    runner: str | None = None
    # int 2 for legacy composes, "3" from dstack 0.6.0 on; never coerce between them.
    manifest_version: int | str | None = None
    hourly_rate: CvmHourlyRateV20260121 | None = None
    billing_interval: str | None = None
    gpu_rental_order: CvmGpuRentalOrderInfoV20260121 | None = None


class CvmInfoDetailV20260121(CvmInfoV20260121):
    compose_file: str | dict | None = None


class PaginatedCvmInfosV20260121(CloudModel):
    items: list[CvmInfoV20260121]
    total: int
    page: int
    page_size: int
    pages: int


class CvmInfoV20260522(CloudModel):
    id: str
    name: str
    app_id: str | None = None
    vm_uuid: str | None = None
    instance_id: str | None = None
    resource: CvmResourceV20260121
    node_info: NodeRef | None = None
    os: CvmOsInfoV20260121 | None = None
    kms_type: KmsType | None = None
    kms_info: CvmKmsInfoV20260121 | None = None
    status: str
    in_progress: bool = False
    progress: CvmProgressInfoV20260121 | None = None
    compose_hash: str | None = None
    docker_compose_hash: str | None = None
    pre_launch_script_hash: str | None = None
    gateway: CvmGatewayInfoV20260121 | None = None
    logs: CvmLogUrlsV20260121 = Field(default_factory=CvmLogUrlsV20260121)
    services: list | None = Field(default_factory=list)
    endpoints: list | None = None
    public_logs: bool | None = None
    public_sysinfo: bool | None = None
    public_tcbinfo: bool | None = None
    gateway_enabled: bool | None = None
    secure_time: bool | None = None
    managed_env: bool = False
    listed: bool = False
    storage_fs: str | None = None
    workspace: WorkspaceRef | None = None
    creator: UserRef | None = None
    created_at: str | None = None
    deleted_at: str | None = None
    project_type: str | None = None
    updated_at: str | None = None
    app_url: str | None = None
    base_image: str | None = None
    features: list[str] | None = Field(default_factory=list)
    runner: str | None = None
    # int 2 for legacy composes, "3" from dstack 0.6.0 on; never coerce between them.
    manifest_version: int | str | None = None
    hourly_rate: CvmHourlyRateV20260121 | None = None
    billing_interval: str | None = None
    gpu_rental_order: CvmGpuRentalOrderInfoV20260121 | None = None


class CvmInfoDetailV20260522(CvmInfoV20260522):
    compose_file: str | dict | None = None


class CvmFinalityWaitTransaction(CloudModel):
    hash: str
    block_number: int
    chain_id: int


class CvmFinalityWaitProgress(CloudModel):
    block_tag: str | None = None
    policy_block_number: int | None = None
    blocks_remaining: int | None = None
    eta_seconds: int | None = None


class CvmFinalityWaitStatus(CloudModel):
    operation: str
    correlation_id: str
    phase: str
    stage: str
    stages: list[str] | None = None
    transaction: CvmFinalityWaitTransaction | None = None
    finality: CvmFinalityWaitProgress


class CvmFinalityFailure(CloudModel):
    operation: str
    correlation_id: str
    failure_reason: str
    failed_at: str


class CvmOperation(CloudModel):
    """One operation of a CVM, as listed by GET /cvms/{id}/operations."""

    correlation_id: str
    operation_type: str
    # Open string: known values are in_progress, completed, failed and cancelled.
    status: str
    finality_wait: CvmFinalityWaitStatus | None = None
    failure_reason: str | None = None
    error_message: str | None = None

    @field_validator("finality_wait", mode="wrap")
    @classmethod
    def _ignore_invalid_finality_wait(cls, value: Any, handler: Any) -> Any:
        # Progress data is optional: a malformed value must not hide the operation status.
        try:
            return handler(value)
        except ValidationError:
            return None

    @model_validator(mode="after")
    def _drop_foreign_finality_wait(self) -> CvmOperation:
        wait = self.finality_wait
        if wait is not None and wait.correlation_id != self.correlation_id:
            self.finality_wait = None
        return self


class CvmOperationsPage(CloudModel):
    items: list[CvmOperation]
    next_cursor: str | None = None
    total: int | None = None


class ReplicaVM(CloudModel):
    """POST /apps/{id}/instances response: a VM plus optional finality_wait."""

    id: str | int
    name: str
    status: str
    teepod_id: int
    app_id: str
    vm_uuid: str | None = None
    instance_id: str | None = None
    app_url: str | None = None
    base_image: str | None = None
    vcpu: int
    memory: int
    disk_size: int
    # int 2 for legacy composes, "3" from dstack 0.6.0 on; never coerce between them.
    manifest_version: int | str | None = None
    version: str | None = None
    runner: str | None = None
    docker_compose_file: str | None = None
    features: list[str] | None = None
    created_at: str
    encrypted_env_pubkey: str | None = None
    finality_wait: CvmFinalityWaitStatus | None = None


class CvmInfoDetailV20261111(CvmInfoDetailV20260522):
    enabled_ssh_access: bool = False
    resource: CvmResourceV20261111
    gpu: CvmGpuInfo | None = None
    dapp_dashboard_url: str | None = None
    syslog_endpoint: str | None = None
    finality_wait: CvmFinalityWaitStatus | None = None
    finality_failure: CvmFinalityFailure | None = None


class PaginatedCvmInfosV20260522(CloudModel):
    items: list[CvmInfoV20260522]
    total: int
    page: int
    page_size: int
    pages: int


# 2025-10-28 (legacy)
class VmInfoV20251028(CloudModel):
    id: str
    name: str
    status: str
    app_id: str
    instance_id: str | None = None


class CvmInfoV20251028(CloudModel):
    hosted: VmInfoV20251028
    name: str
    status: str
    in_progress: bool = False
    kms_info: KmsInfo | None = None


class PaginatedCvmInfosV20251028(CloudModel):
    items: list[CvmInfoV20251028]
    total: int
    page: int
    page_size: int
    pages: int


class CertificateSubject(CloudModel):
    common_name: str | None = None
    organization: str | None = None
    country: str | None = None
    state: str | None = None
    locality: str | None = None


class CertificateIssuer(CloudModel):
    common_name: str | None = None
    organization: str | None = None
    country: str | None = None


class Certificate(CloudModel):
    subject: CertificateSubject
    issuer: CertificateIssuer
    serial_number: str
    not_before: str
    not_after: str
    version: str
    fingerprint: str
    signature_algorithm: str
    sans: list[str] | None = None
    is_ca: bool
    position_in_chain: int | None = None
    quote: str | None = None
    app_id: str | None = None
    cert_usage: str | None = None


class EventLog(CloudModel):
    imr: int
    event_type: int
    digest: str
    event: str
    event_payload: str


class TcbInfo(CloudModel):
    mrtd: str | None
    rootfs_hash: str | None = None
    rtmr0: str | None
    rtmr1: str | None
    rtmr2: str | None
    rtmr3: str | None
    event_log: list[EventLog] = Field(default_factory=list)
    app_compose: str


class CvmAttestation(CloudModel):
    name: str | None = None
    is_online: bool
    is_public: bool = True
    error: str | None = None
    app_certificates: list[Certificate] | None = None
    tcb_info: TcbInfo | None = None
    compose_file: str | None = None


PaginatedCvmInfosAny = (
    PaginatedCvmInfosV20260522 | PaginatedCvmInfosV20260121 | PaginatedCvmInfosV20251028
)
PaginatedCvmInfos = PaginatedCvmInfosV20260522


# Is-Allowed types


class CheckCvmIsAllowedRequest(NodeSelectionRequest, AliasModel):
    cvm_id: str = Field(..., alias="cvmId")
    compose_hash: str | None = None
    device_id: str | None = None


class IsAllowedResultBase(CloudModel):
    app_contract_address: str
    compose_hash: str
    device_id: str
    compose_hash_allowed: bool
    allow_any_device: bool
    device_id_allowed: bool | None = None
    is_allowed: bool
    error: str | None = None


class IsAllowedResultV20260121(IsAllowedResultBase):
    cvm_id: int | None = None


class IsAllowedResultV20260522(IsAllowedResultBase):
    cvm_id: str | None = None


IsAllowedResultAny = IsAllowedResultV20260522 | IsAllowedResultV20260121
IsAllowedResult = IsAllowedResultV20260522


class CheckAppIsAllowedRequest(NodeSelectionRequest, AliasModel):
    app_id: str = Field(..., alias="appId")
    compose_hash: str
    device_id: str | None = None
    chain_id: int | None = None


class CheckAppCvmsIsAllowedRequest(AliasModel):
    app_id: str = Field(..., alias="appId")


class AppCvmsBatchIsAllowedResponseBase(CloudModel):
    is_onchain: bool
    total: int = 0
    allowed_count: int = 0
    denied_count: int = 0
    error_count: int = 0


class AppCvmsBatchIsAllowedResponseV20260121(AppCvmsBatchIsAllowedResponseBase):
    results: list[IsAllowedResultV20260121] = Field(default_factory=list)
    skipped_cvm_ids: list[int] = Field(default_factory=list)


class AppCvmsBatchIsAllowedResponseV20260522(AppCvmsBatchIsAllowedResponseBase):
    results: list[IsAllowedResultV20260522] = Field(default_factory=list)
    skipped_cvm_ids: list[str] = Field(default_factory=list)


class AppCvmsBatchIsAllowedResponseAny(AppCvmsBatchIsAllowedResponseBase):
    results: list[IsAllowedResultV20260522 | IsAllowedResultV20260121] = Field(default_factory=list)
    skipped_cvm_ids: list[int | str] = Field(default_factory=list)


AppCvmsBatchIsAllowedResponse = AppCvmsBatchIsAllowedResponseV20260522


# --- Batch Status ---


class CvmResourceUsage(CloudModel):
    cpu_percent: float | None = None
    memory_used_bytes: int | None = None
    memory_total_bytes: int | None = None
    disk_used_bytes: int | None = None
    disk_total_bytes: int | None = None
    egress_bytes: int | None = None


class GuestEvent(CloudModel):
    event: str
    body: str
    timestamp: float


class CvmOperationStatus(CloudModel):
    type: str | None = None
    phase: str | None = None
    started_at: str | None = None
    correlation_id: str | None = None


class CvmStatus(CloudModel):
    vm_uuid: str
    status: str
    uptime: str | None = None
    in_progress: bool = False
    boot_progress: str | None = None
    boot_error: str | None = None
    shutdown_progress: str | None = None
    events: list[GuestEvent] = Field(default_factory=list)
    operation: CvmOperationStatus | None = None
    resource_usage: CvmResourceUsage | None = None
