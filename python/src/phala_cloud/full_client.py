from __future__ import annotations

import asyncio
import logging
import re
import ssl
import time
from collections.abc import AsyncGenerator, AsyncIterator, Callable, Iterator, Mapping
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime
from typing import Any, Literal, TypedDict, cast
from urllib.parse import quote, urljoin

import httpx
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator
from pydantic import ValidationError as PydanticValidationError

from .action_responses import (
    AppAttestationResponse,
    AppEnvPubkeyResponse,
    AppFilterOptionsResponse,
    AppLaunchTokenResponse,
    AppLaunchTokenStatusResponse,
    AppRevisionDetailResponse,
    AppRevisionsResponse,
    CommitCvmProvisionResponseV20260121,
    CommitCvmProvisionResponseV20260522,
    ComposeFileResponse,
    ComposeHashPreconditionResponse,
    CreatedGpuRentalOrder,
    CvmActionResponseV20260121,
    CvmActionResponseV20260522,
    CvmAnnotationsResponse,
    CvmAttestationResponse,
    CvmContainersResponse,
    CvmInfoResponseV20260121,
    CvmInfoResponseV20260522,
    CvmInitScriptsResponse,
    CvmNetworkResponse,
    CvmStatsResponse,
    CvmUserConfigResponse,
    GenericObject,
    GpuRentalLaunchOptions,
    GpuRentalPaymentRequired,
    GpuRentalStageStatus,
    ImportGithubProfileResponse,
    InProgressResponse,
    InstanceTypesAllResponse,
    InstanceTypesFamilyResponse,
    ListWorkspacesResponse,
    ManagedInitScriptsResponse,
    NextAppIdsResponse,
    PreLaunchScriptUpgradeStatus,
    ProvisionCvmComposeFileUpdateResult,
    ProvisionCvmResponse,
    RefreshInstanceIdResponseV20260121,
    RefreshInstanceIdResponseV20260522,
    RefreshInstanceIdsResponseV20260121,
    RefreshInstanceIdsResponseV20260522,
    SshKeyResponse,
    StageAppLaunchTokenResponse,
    SyncGithubSshKeysResponse,
    WorkspaceNodesResponse,
    WorkspaceQuotasResponse,
    WorkspaceResponse,
)
from .client import AsyncPhalaCloud as _AsyncBase
from .client import PhalaCloud as _SyncBase
from .errors import ApiError, GpuRentalPaymentRequiredError, RequestError, ResourceError
from .finality_wait import (
    DEFAULT_FINALITY_POLL_INTERVAL,
    DEFAULT_FINALITY_TIMEOUT,
    check_wait_arguments,
    find_operation,
    is_transient,
    plain,
    retry_after_seconds,
    terminal_error,
    timeout_error,
)
from .logs import (
    CVM_LOGS_INFO_API_VERSION,
    CvmLogEntry,
    CvmLogFormat,
    CvmLogSource,
    LogFollowIterator,
)
from .logs import afetch_cvm_logs as _afetch_cvm_logs
from .logs import afollow_cvm_logs as _afollow_cvm_logs
from .logs import fetch_cvm_logs as _fetch_cvm_logs
from .logs import follow_cvm_logs as _follow_cvm_logs
from .models.apps import (
    DeviceAllowlistResponseV20260121,
    DeviceAllowlistResponseV20260522,
    DstackAppFullResponseV20260121,
    DstackAppFullResponseV20260522,
    DstackAppListResponseV20260121,
    DstackAppListResponseV20260522,
)
from .models.auth import CurrentUserV20251028, CurrentUserV20260121
from .models.base import CloudModel, NodeSelectionRequest
from .models.cvms import (
    AppCvmsBatchIsAllowedResponseV20260121,
    AppCvmsBatchIsAllowedResponseV20260522,
    CheckAppCvmsIsAllowedRequest,
    CheckAppIsAllowedRequest,
    CheckCvmIsAllowedRequest,
    ComposePatch,
    CvmAvailableOSImage,
    CvmGpuStatus,
    CvmInfoDetailV20261111,
    CvmInfoV20260121,
    CvmInfoV20260522,
    CvmOperation,
    CvmOperationsPage,
    CvmStatus,
    InitScriptSlug,
    IsAllowedResultV20260121,
    IsAllowedResultV20260522,
    PaginatedCvmInfosV20251028,
    PaginatedCvmInfosV20260121,
    PaginatedCvmInfosV20260522,
    ReplicaVM,
)
from .models.kms import (
    GetKmsListResponse,
    GetKmsOnChainDetailResponse,
    KmsContract,
    KmsInfo,
    ListKmsContractNodesResponse,
    ListKmsContractsResponse,
)
from .models.nodes import (
    AvailableNodes,
    CvmCreateResourceGraphV20260121,
    CvmCreateResourceGraphV20260522,
)
from .models.os_images import GetOsImagesRequest, GetOsImagesResponse
from .result import SafeResult


def _logs_api_headers(path: str) -> dict[str, str] | None:
    """Pin the API version that returns CVMInfo.logs; composition needs no pin."""
    if path.rstrip("/").endswith("/composition"):
        return None
    return {"X-Phala-Version": CVM_LOGS_INFO_API_VERSION}


def _cvm_operations_path(cvm_id: str) -> str:
    return f"/cvms/{quote(cvm_id, safe='')}/operations"


class _WatchTransportError(RequestError):
    """A retryable transport failure while reading a watch stream."""


def _is_certificate_error(error: BaseException) -> bool:
    seen: set[int] = set()
    current: BaseException | None = error
    while current is not None and id(current) not in seen:
        if isinstance(current, ssl.SSLCertVerificationError):
            return True
        seen.add(id(current))
        current = current.__cause__ or current.__context__
    return False


class _Hash465Details(TypedDict):
    """Fields of a 465 (hash registration required) error, from either wire format."""

    message: str
    compose_hash: Any
    app_id: Any
    device_id: Any
    kms_info: Any
    commit_token: Any
    commit_url: Any
    api_commit_url: Any
    onchain_status: Any


class _AliasModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True)


_CONFIRM_FINALITY_HEADER = "X-Confirm-Finality-Replacement"


def _confirm_finality_headers(value: str | None) -> dict[str, str]:
    """Header that confirms replacing an update still waiting for chain finality.

    None sends nothing. "none" asks the server to refuse a replacement. Any other
    value is the correlation ID of the waiting update, which confirms it.
    """
    return {} if value is None else {_CONFIRM_FINALITY_HEADER: value}


class ConfirmFinalityReplacementMixin(BaseModel):
    """Optional X-Confirm-Finality-Replacement header, kept out of the request body."""

    confirm_finality_replacement: str | None = Field(default=None, exclude=True)


class CvmIdRequest(BaseModel):
    id: str | None = None
    uuid: str | None = None
    app_id: str | None = None
    instance_id: str | None = None
    cvm_id: str | None = None
    cvmId: str | None = None

    @model_validator(mode="after")
    def _check_one(self) -> CvmIdRequest:
        if not any([self.id, self.uuid, self.app_id, self.instance_id, self.cvm_id, self.cvmId]):
            raise ValueError("One of id/uuid/app_id/instance_id/cvm_id/cvmId is required")
        return self

    @property
    def resolved(self) -> str:
        return (
            self.cvm_id
            or self.cvmId
            or self.id
            or self.uuid
            or self.app_id
            or self.instance_id
            or ""
        )


class CvmCreationRequest(NodeSelectionRequest):
    """Creation payload; node identifies the physical node by name.

    Fields not declared here (``name``, ``compose_file``, ...) are sent as given.
    ``compose_file.runner`` is ``docker-compose`` (default), or, with the
    ``compose_advanced`` feature flag, ``nerdctl-compose`` or ``bash``.
    """

    model_config = ConfigDict(extra="allow")

    # A whole app-compose JSON file, sent instead of compose_file. Needs the
    # compose_advanced feature flag.
    compose_file_raw: str | None = None
    gpu_rental: GpuRentalLaunchOptions | None = None
    # Init scripts provided by Phala Cloud to run on every boot, by name. The
    # server validates the names and fixes the order. The {"env_merge": bool}
    # object form is deprecated; send names.
    init_scripts: list[InitScriptSlug] | dict[Literal["env_merge"], bool] | None = None
    # Deprecated: send init_scripts=["docker_cleanup"].
    enabled_init_scripts_docker_cleanup: bool | None = None
    # Launch token (at least 32 bytes) the guest requires on every boot.
    launch_token: str | None = None
    # Gate the CVM with a token Phala Cloud generates (returned once by the commit).
    generate_launch_token: bool | None = None
    # Host-side key/value metadata stored by the VMM. Needs the cvm_annotations
    # feature flag.
    annotations: dict[str, str] | None = None
    guest_agent_gateway_access: Literal["closed"] | None = None
    # KMS contract slug (e.g. "phala", "eth", "fast-eth", "base").
    kms: str | None = None
    # Deprecated: pass the KMS contract slug in `kms` instead.
    kms_id: str | None = None
    contract_address: str | None = None
    deployer_address: str | None = None


def _cvm_creation_body(request: CvmCreationRequest | Mapping[str, Any]) -> dict[str, Any]:
    return CvmCreationRequest.model_validate(request).model_dump(exclude_unset=True)


CommitCvmProvisionResult = (
    CreatedGpuRentalOrder
    | CommitCvmProvisionResponseV20260121
    | CommitCvmProvisionResponseV20260522
)


def _gpu_rental_payment_error(error: ApiError) -> GpuRentalPaymentRequiredError | None:
    if (
        not isinstance(error, ResourceError)
        or error.status_code != 402
        or error.error_code != "ERR-04-402"
    ):
        return None
    try:
        payment = GpuRentalPaymentRequired.model_validate(error.detail)
    except PydanticValidationError:
        return None
    return GpuRentalPaymentRequiredError(
        payment=payment,
        status_code=error.status_code,
        message=str(error),
        code=error.code,
        detail=error.detail,
        request_id=error.request_id,
        retry_after=error.retry_after,
        error_code=error.error_code,
        structured_details=error.structured_details,
        suggestions=error.suggestions,
        links=error.links,
    )


_GPU_RENTAL_POLL_PATH = re.compile(r"/api/v1/gpu-rental/stages/([A-Za-z0-9_-]+)/status")
_GPU_RENTAL_STAGE_PATH = re.compile(
    r"(/(?:gpu-rental/stages|(?:pay|token-grant)/gpu-order)/)[A-Za-z0-9_-]+"
)


def _redact_gpu_rental_stage_text(value: str, token: str) -> str:
    return _GPU_RENTAL_STAGE_PATH.sub(r"\g<1>REDACTED", value.replace(token, "REDACTED"))


def _redact_gpu_rental_stage_value(value: object, token: str) -> object:
    if isinstance(value, str):
        return _redact_gpu_rental_stage_text(value, token)
    if isinstance(value, list):
        return [_redact_gpu_rental_stage_value(item, token) for item in value]
    if isinstance(value, dict):
        return {
            _redact_gpu_rental_stage_value(key, token): _redact_gpu_rental_stage_value(item, token)
            for key, item in value.items()
        }
    return value


def _redact_gpu_rental_stage_error(error: ApiError, token: str) -> None:
    # Preserve the original error type and metadata while removing tokens from
    # both its rendered message and any structured fields from the response.
    error.args = tuple(_redact_gpu_rental_stage_value(arg, token) for arg in error.args)
    for key, value in vars(error).items():
        setattr(error, key, _redact_gpu_rental_stage_value(value, token))


class _RedactGpuRentalPollUrl(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        # httpx logs the URL object as a positional argument for sync and async
        # requests. Redact only that argument, leaving the status and other logs intact.
        if isinstance(record.args, tuple):
            record.args = tuple(
                arg.copy_with(path="/api/v1/gpu-rental/stages/REDACTED/status")
                if isinstance(arg, httpx.URL) and _GPU_RENTAL_POLL_PATH.fullmatch(arg.path)
                else arg
                for arg in record.args
            )
        return True


logging.getLogger("httpx").addFilter(_RedactGpuRentalPollUrl())


def _gpu_rental_poll_request(
    base_url: httpx.URL, poll_url: str, version: str
) -> tuple[httpx.Request, str]:
    match = _GPU_RENTAL_POLL_PATH.fullmatch(poll_url)
    if match is None:
        raise ValueError("Invalid GPU rental payment status URL.")
    url = httpx.URL(urljoin(str(base_url), poll_url)).copy_with(username=None, password=None)
    # Build separately from the authenticated client so no default headers or
    # session cookies are merged into this token-authenticated request.
    return httpx.Request("GET", url, headers={"X-Phala-Version": version}), match[1]


def _decode_gpu_rental_stage_status(
    decode_or_raise: Callable[[httpx.Response], object], response: httpx.Response, token: str
) -> GpuRentalStageStatus:
    try:
        data = decode_or_raise(response)
    except ApiError as error:
        _redact_gpu_rental_stage_error(error, token)
        raise
    return GpuRentalStageStatus.model_validate(data)


def _replica_body(req: ReplicateCvmRequest) -> dict[str, Any]:
    body: dict[str, Any] = {"os_image": req.os_image}
    if req.node is not None:
        body["node"] = req.node
    if req.encrypted_env is not None:
        body["encrypted_env"] = req.encrypted_env
    if req.compose_hash is not None:
        body["compose_hash"] = req.compose_hash
    if req.kms_urls is not None:
        body["kms_urls"] = req.kms_urls
    if req.gateway_urls is not None:
        body["gateway_urls"] = req.gateway_urls
    return body


class FamilyRequest(BaseModel):
    family: str


class TeamSlugRequest(_AliasModel):
    team_slug: str = Field(alias="teamSlug")


class WorkspaceNodesRequest(_AliasModel):
    team_slug: str = Field(alias="teamSlug")
    page: int | None = Field(default=None, ge=1)
    page_size: int | None = Field(default=None, ge=1, alias="pageSize")


class AppIdRequest(_AliasModel):
    app_id: str = Field(alias="appId")


class AppRevisionsRequest(_AliasModel):
    app_id: str = Field(alias="appId")
    page: int | None = Field(default=None, ge=1)
    page_size: int | None = Field(default=None, ge=1)


class SetAppLaunchTokenRequest(_AliasModel):
    app_id: str = Field(alias="appId")
    # Token to issue (at least 32 bytes). Leave unset to have Phala Cloud generate one.
    launch_token: str | None = None


class StageAppLaunchTokenRequest(_AliasModel):
    app_id: str = Field(alias="appId")
    # Stage the newest token's hash ("newest"), or the removal of the hash ("none").
    target: Literal["newest", "none"]
    # Check and preview every CVM without storing any draft.
    dry_run: bool = False


class CreateAppInstanceRequest(NodeSelectionRequest, _AliasModel):
    app_id: str = Field(alias="appId")
    name: str | None = None
    docker_compose_file: str | None = None
    pre_launch_script: str | None = None
    encrypted_env: str | None = None
    compose_hash: str | None = None
    token: str | None = None
    transaction_hash: str | None = None
    os_image: str | None = None
    kms_urls: list[str] | None = None
    gateway_urls: list[str] | None = None


class AppRevisionDetailRequest(_AliasModel):
    app_id: str = Field(alias="appId")
    revision_id: str = Field(alias="revisionId")
    raw_compose_file: bool | None = Field(default=None, alias="rawComposeFile")


class KeyIdRequest(_AliasModel):
    key_id: str = Field(alias="keyId")


class GithubUserRequest(BaseModel):
    github_username: str


class CreateSshKeyRequest(BaseModel):
    name: str
    public_key: str


class KmsInfoRequest(BaseModel):
    kms_id: str


class KmsPubkeyRequest(BaseModel):
    kms: str
    app_id: str


class NextAppIdsRequest(BaseModel):
    counts: int = Field(default=1, ge=1, le=20)


class StatusBatchRequest(_AliasModel):
    vm_uuids: list[str] = Field(alias="vmUuids")


CvmInfoResult = CvmInfoResponseV20260121 | CvmInfoResponseV20260522 | CvmInfoDetailV20261111


class GetCvmInfoRequest(CvmIdRequest):
    include_compose: bool | None = None


class RestartCvmRequest(CvmIdRequest):
    force: bool = False


class UpgradePreLaunchScriptRequest(ConfirmFinalityReplacementMixin, CvmIdRequest):
    """Phase 2 fields are only needed for contract-owned KMS (ETHEREUM/BASE).

    The first call returns precondition_required with a compose hash to
    register on-chain; the retry carries that hash and the transaction that
    registered it.
    """

    compose_hash: str | None = None
    transaction_hash: str | None = None


def _upgrade_pre_launch_script_headers(req: UpgradePreLaunchScriptRequest) -> dict[str, str]:
    headers: dict[str, str] = {}
    if req.compose_hash:
        headers["X-Compose-Hash"] = req.compose_hash
    if req.transaction_hash:
        headers["X-Transaction-Hash"] = req.transaction_hash
    headers.update(_confirm_finality_headers(req.confirm_finality_replacement))
    return headers


class ReplicateCvmRequest(NodeSelectionRequest, CvmIdRequest):
    os_image: str | None = Field(default=None, min_length=1)
    encrypted_env: str | None = None
    compose_hash: str | None = None
    kms_urls: list[str] | None = None
    gateway_urls: list[str] | None = None


class UpdateResourcesRequest(ConfirmFinalityReplacementMixin, CvmIdRequest):
    vcpu: float | None = None
    memory: float | None = None
    disk_size: float | None = None
    instance_type: str | None = None
    allow_restart: bool | None = Field(
        default=None,
        deprecated="The API ignores allow_restart and restarts the CVM when a resize needs it.",
        exclude=True,
    )


class UpdateVisibilityRequest(ConfirmFinalityReplacementMixin, CvmIdRequest):
    public_sysinfo: bool
    public_logs: bool
    public_tcbinfo: bool | None = None


class UpdateOsImageRequest(CvmIdRequest):
    os_image_name: str


class KmsOnChainDetailRequest(BaseModel):
    chain: str


class GetAppDeviceAllowlistRequest(_AliasModel):
    app_id: str = Field(alias="appId")


class RefreshCvmInstanceIdRequest(CvmIdRequest):
    overwrite: bool = False
    dry_run: bool = False


class RefreshCvmInstanceIdsRequest(BaseModel):
    cvm_ids: list[str] | None = None
    running_only: bool | None = None
    missing_only: bool | None = None
    overwrite: bool | None = None
    limit: int | None = Field(default=None, ge=1, le=500)
    dry_run: bool | None = None


class IssueCvmSshCertificateRequest(CvmIdRequest):
    public_key: str


class CvmSshCertificateResponse(BaseModel):
    certificate: str
    expires_at: datetime
    app_id: str
    principal: str
    principal_type: Literal["app_id", "instance_id"]
    key_id: str


class UpdateCvmSshKeysRequest(CvmIdRequest):
    ssh_key_ids: list[str]
    usernames: list[str] | None = None
    apply_now: bool = False


class UpdateCvmAnnotationsRequest(CvmIdRequest):
    # Replaces every annotation; an empty map clears them.
    annotations: dict[str, str]


class CvmSshKey(BaseModel):
    id: str
    owner_user_id: str
    owner_username: str
    added_by_user_id: str
    name: str
    public_key: str
    fingerprint: str
    key_type: str


class CvmSshKeysResponse(BaseModel):
    keys: list[CvmSshKey]
    restart_required: bool


class GetCvmOperationsRequest(CvmIdRequest):
    cursor: str | None = None
    limit: int | None = Field(default=None, ge=1, le=500)
    start_time: str | None = None
    end_time: str | None = None
    operation_types: list[str] | None = None
    correlation_id: str | None = None

    def query(self) -> dict[str, Any]:
        return self.model_dump(
            include={
                "cursor",
                "limit",
                "start_time",
                "end_time",
                "operation_types",
                "correlation_id",
            },
            exclude_none=True,
        )


class CommitCvmUpdateRequest(ConfirmFinalityReplacementMixin, CvmIdRequest):
    token: str
    compose_hash: str | None = None
    transaction_hash: str | None = None


class CommitCvmUpdateResult(BaseModel):
    correlation_id: str
    status: str


class WatchCvmStateRequest(CvmIdRequest):
    model_config = ConfigDict(populate_by_name=True)

    target: str
    interval: int = Field(default=5, ge=5, le=30)
    timeout: int = Field(default=300, ge=10, le=600)
    max_retries: int | None = Field(default=None, ge=0, alias="maxRetries")
    retry_delay: float = Field(default=5.0, ge=0, alias="retryDelay")


class GpuSpec(BaseModel):
    slot: str
    product_id: str | None = None


class GpuConfig(BaseModel):
    """GPU assignment for a CVM update.

    ``gpus`` lists the device slots to attach; ``attach_mode="all"`` attaches
    every GPU on the node instead.
    """

    gpus: list[GpuSpec]
    attach_mode: str | None = None


class PatchCvmRequest(ConfirmFinalityReplacementMixin, CvmIdRequest):
    model_config = ConfigDict(populate_by_name=True)

    docker_compose_file: str | None = None
    pre_launch_script: str | None = None
    allowed_envs: list[str] | None = None
    public_logs: bool | None = None
    public_sysinfo: bool | None = None
    public_tcbinfo: bool | None = None
    encrypted_env: str | None = None
    user_config: str | None = None
    gpus: GpuConfig | None = None
    vcpu: int | None = None
    memory: int | None = None
    disk_size: int | None = None
    instance_type: str | None = None
    image: str | None = None
    shutdown_timeout: int | None = None
    allow_force_stop: bool | None = None
    guest_agent_gateway_access: Literal["closed"] | None = None
    # Rejects a change if this is no longer the CVM's stored compose hash.
    expected_compose_hash: str | None = None
    # JSON Merge Patch of the app compose; only the fields set on it are sent.
    compose: ComposePatch | None = None
    # Init scripts provided by Phala Cloud that this CVM runs, by name, replacing
    # the current set. The server validates the names and fixes the order.
    init_scripts: list[InitScriptSlug] | None = None
    # Confirms turning on docker_cleanup, runtime_tmpfs or requirements.ephemeral_data_disk,
    # which erase data on every boot.
    confirm_data_wipe: bool | None = None
    # Sent as the X-Prepare-Only header: on contract-owned KMS, a 465 response
    # then carries a commit token for multisig approval.
    prepare_only: bool = Field(default=False, alias="prepareOnly", exclude=True)

    def body(self) -> dict[str, Any]:
        body = self.model_dump(
            exclude={"id", "uuid", "app_id", "instance_id", "cvm_id", "cvmId", "compose"},
            exclude_unset=True,
        )
        if self.compose is not None:
            # A None the caller set is a merge-patch removal and must be sent.
            body["compose"] = self.compose.model_dump(exclude_unset=True)
        return body

    def headers(self) -> dict[str, str] | None:
        headers = _confirm_finality_headers(self.confirm_finality_replacement)
        if self.prepare_only:
            headers["X-Prepare-Only"] = "true"
        return headers or None


class ConfirmCvmPatchRequest(ConfirmFinalityReplacementMixin, CvmIdRequest):
    compose_hash: str = Field(alias="composeHash")
    transaction_hash: str = Field(alias="transactionHash")

    model_config = ConfigDict(populate_by_name=True)


class _ExtMixin:
    config: Any

    def _v20260121_model(self, old_model: Any, new_model: Any) -> Any:
        return old_model if self.config.version == "2026-01-21" else new_model

    @staticmethod
    def _loose_validate(data: Any) -> Any:
        if data is None:
            return None
        if isinstance(data, list):
            if all(isinstance(item, BaseModel) for item in data):
                return data
            return TypeAdapter(list[CloudModel]).validate_python(data)
        if isinstance(data, dict):
            return CloudModel.model_validate(data)
        return data

    @staticmethod
    def _extract_465_fields(exc: Exception) -> _Hash465Details | None:
        """Parse a 465 (hash registration required) error; the single owner of its fields."""
        if getattr(exc, "status_code", None) != 465:
            return None
        detail = getattr(exc, "detail", None)
        if not isinstance(detail, dict):
            return None
        message = detail.get("message", "Compose hash verification required")

        # StructuredError format: fields live inside a `details` array.
        details_array = detail.get("details")
        if isinstance(details_array, list):
            field_map: dict[str, Any] = {
                item["field"]: item["value"]
                for item in details_array
                if isinstance(item, dict) and "field" in item and "value" in item
            }
            if field_map.get("compose_hash") is not None or field_map.get("app_id") is not None:
                return {
                    "message": message,
                    "compose_hash": field_map.get("compose_hash", ""),
                    "app_id": str(field_map.get("app_id") or ""),
                    "device_id": field_map.get("device_id", ""),
                    "kms_info": field_map.get("kms_info"),
                    "commit_token": field_map.get("commit_token"),
                    "commit_url": field_map.get("commit_url"),
                    "api_commit_url": field_map.get("api_commit_url"),
                    "onchain_status": field_map.get("onchain_status"),
                }

        # Legacy flat format: fields are top-level in `detail`.
        if detail.get("compose_hash") is not None or detail.get("app_id") is not None:
            return {
                "message": message,
                "compose_hash": detail.get("compose_hash"),
                "app_id": detail.get("app_id"),
                "device_id": detail.get("device_id"),
                "kms_info": detail.get("kms_info"),
                "commit_token": None,
                "commit_url": None,
                "api_commit_url": None,
                "onchain_status": None,
            }

        return None

    @classmethod
    def _patch_cvm_hash_required(cls, exc: ApiError) -> dict[str, Any] | None:
        fields = cls._extract_465_fields(exc)
        if fields is None:
            return None
        return {"requires_on_chain_hash": True, **fields}

    @staticmethod
    def _accepted_cvm_update(data: Any) -> dict[str, Any]:
        correlation_id = ""
        payload: dict[str, Any] = {}
        if isinstance(data, dict):
            payload = data
            correlation_id = str(data.get("correlation_id") or "")
        elif data is not None:
            correlation_id = str(getattr(data, "correlation_id", "") or "")
            payload = getattr(data, "model_dump", lambda: {})()
        result = {"requires_on_chain_hash": False, "correlation_id": correlation_id}
        for key in ("status", "finality_wait", "message", "port_policy_unlisted_ports"):
            if key in payload:
                result[key] = payload[key]
        return result

    @classmethod
    def _confirmed_cvm_patch(cls, data: Any) -> dict[str, Any]:
        accepted = cls._accepted_cvm_update(data)
        return {
            key: accepted[key]
            for key in ("correlation_id", "port_policy_unlisted_ports")
            if key in accepted
        }

    def _model_for_response(self, method: str, path: str, version: str | None = None) -> Any | None:
        m = method.upper()
        if version is None:
            version = self.config.version

        if m == "GET" and path == "/auth/me":
            return (
                CurrentUserV20251028
                if self.config.version == "2025-10-28"
                else CurrentUserV20260121
            )
        if m == "GET" and path == "/teepods/available":
            return AvailableNodes
        if m == "GET" and path == "/teepods/cvm-create-resources":
            return (
                CvmCreateResourceGraphV20260121
                if self.config.version == "2026-01-21"
                else CvmCreateResourceGraphV20260522
            )
        if m == "GET" and path == "/cvms/paginated":
            if self.config.version == "2025-10-28":
                return PaginatedCvmInfosV20251028
            if self.config.version == "2026-01-21":
                return PaginatedCvmInfosV20260121
            return PaginatedCvmInfosV20260522
        if m == "GET" and path == "/kms":
            return ListKmsContractsResponse if version >= "2026-06-23" else GetKmsListResponse
        if m == "GET" and path == "/instance-types":
            return InstanceTypesAllResponse
        if m == "GET" and re.fullmatch(r"/instance-types/[^/]+", path):
            return InstanceTypesFamilyResponse
        if m == "GET" and path == "/workspaces":
            return ListWorkspacesResponse
        if m == "GET" and re.fullmatch(r"/workspaces/[^/]+", path):
            return WorkspaceResponse
        if m == "GET" and re.fullmatch(r"/workspaces/[^/]+/nodes", path):
            return WorkspaceNodesResponse
        if m == "GET" and re.fullmatch(r"/workspaces/[^/]+/quotas", path):
            return WorkspaceQuotasResponse

        if m == "POST" and path == "/cvms/provision":
            return ProvisionCvmResponse
        if m == "POST" and path == "/cvms":
            return CreatedGpuRentalOrder | self._v20260121_model(
                CommitCvmProvisionResponseV20260121,
                CommitCvmProvisionResponseV20260522,
            )
        if m == "POST" and re.fullmatch(r"/cvms/[^/]+/compose_file/provision", path):
            return ProvisionCvmComposeFileUpdateResult
        if m == "POST" and re.fullmatch(r"/apps/[^/]+/instances", path):
            return ReplicaVM

        if m == "PATCH" and re.fullmatch(r"/cvms/[^/]+/envs", path):
            return InProgressResponse | ComposeHashPreconditionResponse
        if m == "PATCH" and re.fullmatch(r"/cvms/[^/]+/docker-compose", path):
            return InProgressResponse | ComposeHashPreconditionResponse
        if m == "PATCH" and re.fullmatch(r"/cvms/[^/]+/pre-launch-script", path):
            return InProgressResponse | ComposeHashPreconditionResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/pre-launch-script/upgrade-status", path):
            return PreLaunchScriptUpgradeStatus
        if m == "POST" and re.fullmatch(
            r"/cvms/[^/]+/pre-launch-script/upgrade-to-latest-official", path
        ):
            return InProgressResponse | ComposeHashPreconditionResponse
        if m == "PATCH" and re.fullmatch(r"/cvms/[^/]+/os-image", path):
            return InProgressResponse | None
        if m == "PATCH" and re.fullmatch(r"/cvms/[^/]+/compose_file", path):
            # 202 with the accepted update, or no body on the direct path.
            return InProgressResponse | None

        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/state", path):
            return self._v20260121_model(CvmInfoResponseV20260121, CvmInfoResponseV20260522)
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/available-os-images", path):
            return list[CvmAvailableOSImage]
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/pre-launch-script", path):
            return str
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/docker-compose\.yml", path):
            return str
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/compose_file", path):
            return ComposeFileResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/stats", path):
            return CvmStatsResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/network", path):
            return CvmNetworkResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/composition", path):
            return CvmContainersResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/attestation", path):
            return CvmAttestationResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/user_config", path):
            return CvmUserConfigResponse
        if m in {"GET", "PUT"} and re.fullmatch(r"/cvms/[^/]+/annotations", path):
            return CvmAnnotationsResponse
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/init-scripts", path):
            return CvmInitScriptsResponse
        if m == "GET" and path == "/managed-init-scripts":
            return ManagedInitScriptsResponse
        if m == "POST" and re.fullmatch(r"/apps/[^/]+/launch-token", path):
            return AppLaunchTokenResponse
        if m == "GET" and re.fullmatch(r"/apps/[^/]+/launch-token", path):
            return AppLaunchTokenStatusResponse
        if m == "POST" and re.fullmatch(r"/apps/[^/]+/launch-token/stage", path):
            return StageAppLaunchTokenResponse
        if m == "POST" and re.fullmatch(r"/apps/[^/]+/launch-token/cancel", path):
            return type(None)
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+/gpu-status", path):
            return CvmGpuStatus
        if m == "GET" and re.fullmatch(r"/cvms/[^/]+", path):
            if version >= "2026-11-11":
                return CvmInfoDetailV20261111
            return self._v20260121_model(CvmInfoResponseV20260121, CvmInfoResponseV20260522)
        if m == "GET" and re.fullmatch(r"/kms/on-chain/[^/]+", path):
            return GetKmsOnChainDetailResponse
        if m == "GET" and re.fullmatch(r"/kms/[^/]+/nodes", path):
            return ListKmsContractNodesResponse
        if m == "GET" and re.fullmatch(r"/kms/[^/]+", path):
            return KmsContract if version >= "2026-06-23" else KmsInfo
        if m == "GET" and re.fullmatch(r"/kms/[^/]+/pubkey/[^/]+", path):
            return AppEnvPubkeyResponse
        if m == "GET" and path == "/kms/phala/next_app_id":
            return NextAppIdsResponse

        if m == "GET" and path == "/user/ssh-keys":
            return list[SshKeyResponse]
        if m == "POST" and path == "/user/ssh-keys":
            return SshKeyResponse
        if m == "POST" and path == "/user/ssh-keys/github-profile":
            return ImportGithubProfileResponse
        if m == "POST" and path == "/user/ssh-keys/github-sync":
            return SyncGithubSshKeysResponse

        if m == "POST" and re.fullmatch(
            r"/cvms/[^/]+/(start|stop|shutdown|restart|replicas)", path
        ):
            return self._v20260121_model(CvmActionResponseV20260121, CvmActionResponseV20260522)
        if m == "PATCH" and re.fullmatch(r"/cvms/[^/]+/instance-id", path):
            return self._v20260121_model(
                RefreshInstanceIdResponseV20260121,
                RefreshInstanceIdResponseV20260522,
            )
        if m == "PATCH" and path == "/cvms/instance-ids":
            return self._v20260121_model(
                RefreshInstanceIdsResponseV20260121,
                RefreshInstanceIdsResponseV20260522,
            )
        if m == "POST" and re.fullmatch(r"/cvms/[^/]+/is-allowed", path):
            return self._v20260121_model(IsAllowedResultV20260121, IsAllowedResultV20260522)

        if m == "GET" and path == "/apps":
            return self._v20260121_model(
                DstackAppListResponseV20260121, DstackAppListResponseV20260522
            )
        if m == "GET" and path == "/apps/filter-options":
            return AppFilterOptionsResponse
        if m == "GET" and re.fullmatch(r"/apps/[^/]+/device-allowlist", path):
            return self._v20260121_model(
                DeviceAllowlistResponseV20260121,
                DeviceAllowlistResponseV20260522,
            )
        if m == "GET" and re.fullmatch(r"/apps/[^/]+/cvms", path):
            return self._v20260121_model(list[CvmInfoV20260121], list[CvmInfoV20260522])
        if m == "POST" and re.fullmatch(r"/apps/[^/]+/is-allowed", path):
            return self._v20260121_model(IsAllowedResultV20260121, IsAllowedResultV20260522)
        if m == "POST" and re.fullmatch(r"/apps/[^/]+/cvms/is-allowed", path):
            return self._v20260121_model(
                AppCvmsBatchIsAllowedResponseV20260121,
                AppCvmsBatchIsAllowedResponseV20260522,
            )
        if m == "GET" and re.fullmatch(r"/apps/[^/]+/revisions", path):
            return AppRevisionsResponse
        if m == "GET" and re.fullmatch(r"/apps/[^/]+/revisions/[^/]+", path):
            return AppRevisionDetailResponse
        if m == "GET" and re.fullmatch(r"/apps/[^/]+/attestations", path):
            return AppAttestationResponse
        if m == "GET" and re.fullmatch(r"/apps/[^/]+", path):
            return self._v20260121_model(
                DstackAppFullResponseV20260121, DstackAppFullResponseV20260522
            )

        if m == "GET" and path == "/os-images":
            return GetOsImagesResponse

        if m == "POST" and path == "/status/batch":
            return dict[str, GenericObject]

        if m == "DELETE":
            return type(None)

        # Most resources return JSON objects with extendable fields.
        if m in {"GET", "POST", "PATCH", "PUT"}:
            if re.fullmatch(r"/cvms/[^/]+(?:/.+)?", path):
                return GenericObject
            if re.fullmatch(r"/apps(?:/.+)?", path):
                return GenericObject

        return None

    def _validate_by_model(self, model: Any, data: Any) -> Any:
        if model is None:
            return data
        if model is type(None):
            return None
        return TypeAdapter(model).validate_python(data)

    def _normalize_path(self, path: str) -> str:
        if path.startswith("http://") or path.startswith("https://"):
            # Best effort fallback: use suffix after /api/v1
            marker = "/api/v1"
            idx = path.find(marker)
            if idx >= 0:
                path = path[idx + len(marker) :]
        return path.split("?", 1)[0]


class PhalaCloud(_SyncBase, _ExtMixin):
    @contextmanager
    def _watch_stream(
        self, req: WatchCvmStateRequest, params: Mapping[str, str]
    ) -> Iterator[httpx.Response]:
        path = f"/cvms/{req.resolved}/state"
        headers = self.config.merged_headers(
            {"Accept": "text/event-stream", "Cache-Control": "no-cache"}
        )
        timeout = httpx.Timeout(
            connect=self._client.timeout.connect,
            read=req.timeout + req.interval + 5,
            write=self._client.timeout.write,
            pool=self._client.timeout.pool,
        )
        try:
            with self._client.stream(
                "GET", path, follow_redirects=False, params=params, headers=headers, timeout=timeout
            ) as response:
                if not response.is_success:
                    response.read()
                    self._decode_or_raise(response)
                yield response
        except (httpx.NetworkError, httpx.TimeoutException, httpx.RemoteProtocolError) as exc:
            if _is_certificate_error(exc):
                raise RequestError(str(exc)) from exc
            raise _WatchTransportError(str(exc)) from exc
        except httpx.HTTPError as exc:
            raise RequestError(str(exc)) from exc

    def request(self, method: str, path: str, **kwargs: Any) -> Any:
        data = super().request(method, path, **kwargs)
        version = (kwargs.get("headers") or {}).get("X-Phala-Version", self.config.version)
        model = self._model_for_response(method, self._normalize_path(path), version)
        return self._validate_by_model(model, data)

    def get(self, path: str, *, params: Mapping[str, Any] | None = None) -> Any:
        return self.request("GET", path, params=params)

    def post(
        self,
        path: str,
        *,
        json: Any | None = None,
        content: Any | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> Any:
        return self.request("POST", path, json=json, content=content, headers=headers)

    def list_all_instance_type_families(self) -> Any:
        return self.get("/instance-types")

    def safe_list_all_instance_type_families(self) -> SafeResult[Any]:
        return self.safe(self.list_all_instance_type_families)

    def list_family_instance_types(self, request: FamilyRequest | Mapping[str, Any]) -> Any:
        req = FamilyRequest.model_validate(request)
        return self._loose_validate(self.get(f"/instance-types/{req.family}"))

    def safe_list_family_instance_types(
        self, request: FamilyRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.list_family_instance_types, request)

    def list_workspaces(self, request: Mapping[str, Any] | None = None) -> Any:
        params = dict(request or {})
        return self._loose_validate(self.get("/workspaces", params=params or None))

    def safe_list_workspaces(self, request: Mapping[str, Any] | None = None) -> SafeResult[Any]:
        return self.safe(self.list_workspaces, request)

    def get_workspace(self, request: str | TeamSlugRequest | Mapping[str, Any]) -> Any:
        if isinstance(request, str):
            team_slug = request
        else:
            req = TeamSlugRequest.model_validate(request)
            team_slug = req.team_slug
        return self._loose_validate(self.get(f"/workspaces/{team_slug}"))

    def safe_get_workspace(
        self, request: str | TeamSlugRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_workspace, request)

    def get_workspace_nodes(self, request: WorkspaceNodesRequest | Mapping[str, Any]) -> Any:
        req = WorkspaceNodesRequest.model_validate(request)
        params = {"page": req.page, "page_size": req.page_size}
        params = {k: v for k, v in params.items() if v is not None}
        return self._loose_validate(
            self.get(f"/workspaces/{req.team_slug}/nodes", params=params or None)
        )

    def safe_get_workspace_nodes(
        self, request: WorkspaceNodesRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_workspace_nodes, request)

    def get_workspace_quotas(self, request: str | TeamSlugRequest | Mapping[str, Any]) -> Any:
        if isinstance(request, str):
            team_slug = request
        else:
            req = TeamSlugRequest.model_validate(request)
            team_slug = req.team_slug
        return self._loose_validate(self.get(f"/workspaces/{team_slug}/quotas"))

    def safe_get_workspace_quotas(
        self, request: str | TeamSlugRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_workspace_quotas, request)

    def get_cvm_info(self, request: CvmIdRequest | Mapping[str, Any]) -> CvmInfoResult:
        req = GetCvmInfoRequest.model_validate(request, from_attributes=True)
        params = {} if req.include_compose is None else {"include_compose": req.include_compose}
        return self._loose_validate(self.get(f"/cvms/{req.resolved}", params=params or None))

    def safe_get_cvm_info(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmInfoResult]:
        return self.safe(self.get_cvm_info, request)

    def get_cvm_gpu_status(self, request: CvmIdRequest | Mapping[str, Any]) -> CvmGpuStatus:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self.get(f"/cvms/{cvm_id}/gpu-status")

    def safe_get_cvm_gpu_status(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmGpuStatus]:
        return self.safe(self.get_cvm_gpu_status, request)

    def provision_cvm(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> ProvisionCvmResponse:
        """Prepare a CVM creation (phase 1 of the two-phase create).

        POSTs the provision payload to /cvms and returns app_id, compose_hash,
        the env-encryption pubkey, and a one-time commit token. The legacy
        POST /cvms/provision endpoint remains available but is deprecated.
        """
        body = _cvm_creation_body(request)
        if "compose_file" in body:
            cf = dict(body["compose_file"])
            cf.setdefault("name", "")
            body["compose_file"] = cf
        # Bypass path-based response dispatch: POST /cvms maps to the commit
        # response model, but this call returns a provision response.
        data = _SyncBase.request(self, "POST", "/cvms", json=body)
        return ProvisionCvmResponse.model_validate(data)

    def safe_provision_cvm(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> SafeResult[ProvisionCvmResponse]:
        return self.safe(self.provision_cvm, request)

    def commit_cvm_provision(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> CommitCvmProvisionResult:
        """Commit a provisioned CVM, creating the actual instance.

        Pass the token from provision_cvm (preferred), or app_id + compose_hash
        for the legacy commit. This endpoint is idempotent: submitting the same
        app_id + compose_hash again returns the existing CVM. A different
        compose_hash for the same app_id raises ResourceError with error_code
        CVM_APP_ID_CONFLICT (409).
        """
        try:
            return cast(
                CommitCvmProvisionResult, self.post("/cvms", json=_cvm_creation_body(request))
            )
        except ApiError as error:
            if payment_error := _gpu_rental_payment_error(error):
                raise payment_error from error
            raise

    def safe_commit_cvm_provision(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> SafeResult[CommitCvmProvisionResult]:
        return self.safe(self.commit_cvm_provision, request)

    def get_gpu_rental_stage_status(self, poll_url: str) -> GpuRentalStageStatus:
        """Read the status at the payment challenge's relative poll URL."""
        request, token = _gpu_rental_poll_request(
            self._client.base_url, poll_url, self.config.version
        )
        try:
            response = self._client.send(request, auth=None, follow_redirects=False)
        except httpx.HTTPError as exc:
            transport_error = RequestError(_redact_gpu_rental_stage_text(str(exc), token))
        else:
            return _decode_gpu_rental_stage_status(self._decode_or_raise, response, token)
        # The original transport error includes the token-bearing request.
        raise transport_error

    def get_cvm_compose_file(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/compose_file"))

    def safe_get_cvm_compose_file(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_cvm_compose_file, request)

    def provision_cvm_compose_file_update(
        self, request: Mapping[str, Any]
    ) -> ProvisionCvmComposeFileUpdateResult:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        body = dict(req.get("app_compose") or {})
        if "update_env_vars" in req:
            body["update_env_vars"] = req["update_env_vars"]
        # confirm_data_wipe confirms turning on docker_cleanup, runtime_tmpfs or
        # requirements.ephemeral_data_disk, which erase data on every boot.
        if "confirm_data_wipe" in req:
            body["confirm_data_wipe"] = req["confirm_data_wipe"]
        return self._validate(
            ProvisionCvmComposeFileUpdateResult,
            self.post(f"/cvms/{cvm_id}/compose_file/provision", json=body),
        )

    def safe_provision_cvm_compose_file_update(
        self, request: Mapping[str, Any]
    ) -> SafeResult[ProvisionCvmComposeFileUpdateResult]:
        return self.safe(self.provision_cvm_compose_file_update, request)

    def commit_cvm_compose_file_update(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        body = {
            "compose_hash": req.get("compose_hash"),
            "encrypted_env": req.get("encrypted_env"),
            "env_keys": req.get("env_keys"),
            "update_env_vars": req.get("update_env_vars"),
        }
        if req.get("transaction_hash") is not None:
            body["transaction_hash"] = req["transaction_hash"]
        return self._loose_validate(
            self.request(
                "PATCH",
                f"/cvms/{cvm_id}/compose_file",
                json=body,
                headers=_confirm_finality_headers(req.get("confirm_finality_replacement")),
            )
        )

    def safe_commit_cvm_compose_file_update(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.commit_cvm_compose_file_update, request)

    def update_cvm_envs(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        body = {
            "encrypted_env": req.get("encrypted_env"),
            "env_keys": req.get("env_keys"),
            "compose_hash": req.get("compose_hash"),
            "transaction_hash": req.get("transaction_hash"),
        }
        try:
            return self._loose_validate(
                self.request(
                    "PATCH",
                    f"/cvms/{cvm_id}/envs",
                    json=body,
                    headers=_confirm_finality_headers(req.get("confirm_finality_replacement")),
                )
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    def safe_update_cvm_envs(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.update_cvm_envs, request)

    def update_docker_compose(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        headers: dict[str, str] = {"Content-Type": "text/yaml"}
        if req.get("compose_hash"):
            headers["X-Compose-Hash"] = str(req["compose_hash"])
        if req.get("transaction_hash"):
            headers["X-Transaction-Hash"] = str(req["transaction_hash"])
        headers.update(_confirm_finality_headers(req.get("confirm_finality_replacement")))
        try:
            return self._loose_validate(
                self.request(
                    "PATCH",
                    f"/cvms/{cvm_id}/docker-compose",
                    content=str(req.get("docker_compose_file", "")),
                    headers=headers,
                ),
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    def safe_update_docker_compose(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.update_docker_compose, request)

    def update_pre_launch_script(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        headers: dict[str, str] = {"Content-Type": "text/plain"}
        if req.get("compose_hash"):
            headers["X-Compose-Hash"] = str(req["compose_hash"])
        if req.get("transaction_hash"):
            headers["X-Transaction-Hash"] = str(req["transaction_hash"])
        headers.update(_confirm_finality_headers(req.get("confirm_finality_replacement")))
        try:
            return self._loose_validate(
                self.request(
                    "PATCH",
                    f"/cvms/{cvm_id}/pre-launch-script",
                    content=str(req.get("pre_launch_script", "")),
                    headers=headers,
                ),
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    def safe_update_pre_launch_script(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.update_pre_launch_script, request)

    def get_cvm_pre_launch_script(self, request: CvmIdRequest | Mapping[str, Any]) -> str:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return str(self.get(f"/cvms/{cvm_id}/pre-launch-script"))

    def safe_get_cvm_pre_launch_script(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[str]:
        return self.safe(self.get_cvm_pre_launch_script, request)

    def get_pre_launch_script_upgrade_status(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> PreLaunchScriptUpgradeStatus:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return cast(
            PreLaunchScriptUpgradeStatus,
            self._loose_validate(self.get(f"/cvms/{cvm_id}/pre-launch-script/upgrade-status")),
        )

    def safe_get_pre_launch_script_upgrade_status(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[PreLaunchScriptUpgradeStatus]:
        return self.safe(self.get_pre_launch_script_upgrade_status, request)

    def upgrade_pre_launch_script(
        self, request: UpgradePreLaunchScriptRequest | Mapping[str, Any]
    ) -> Any:
        req = UpgradePreLaunchScriptRequest.model_validate(request)
        try:
            return self._loose_validate(
                self.request(
                    "POST",
                    f"/cvms/{req.resolved}/pre-launch-script/upgrade-to-latest-official",
                    headers=_upgrade_pre_launch_script_headers(req),
                ),
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    def safe_upgrade_pre_launch_script(
        self, request: UpgradePreLaunchScriptRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.upgrade_pre_launch_script, request)

    def start_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.post(f"/cvms/{cvm_id}/start"))

    def safe_start_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.start_cvm, request)

    def stop_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.post(f"/cvms/{cvm_id}/stop"))

    def safe_stop_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.stop_cvm, request)

    def shutdown_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.post(f"/cvms/{cvm_id}/shutdown"))

    def safe_shutdown_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.shutdown_cvm, request)

    def restart_cvm(self, request: RestartCvmRequest | Mapping[str, Any]) -> Any:
        req = RestartCvmRequest.model_validate(request)
        return self._loose_validate(
            self.post(f"/cvms/{req.resolved}/restart", json={"force": req.force})
        )

    def safe_restart_cvm(self, request: RestartCvmRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.restart_cvm, request)

    def delete_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> None:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        self.request("DELETE", f"/cvms/{cvm_id}")
        return None

    def safe_delete_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[None]:
        return self.safe(self.delete_cvm, request)

    def get_cvm_stats(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/stats"))

    def safe_get_cvm_stats(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.get_cvm_stats, request)

    def get_cvm_network(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/network"))

    def safe_get_cvm_network(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.get_cvm_network, request)

    def get_cvm_docker_compose(self, request: CvmIdRequest | Mapping[str, Any]) -> str:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return str(self.get(f"/cvms/{cvm_id}/docker-compose.yml"))

    def safe_get_cvm_docker_compose(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[str]:
        return self.safe(self.get_cvm_docker_compose, request)

    def get_cvm_containers_stats(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/composition"))

    def safe_get_cvm_containers_stats(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_cvm_containers_stats, request)

    def get_cvm_attestation(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/attestation"))

    def safe_get_cvm_attestation(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_cvm_attestation, request)

    def update_cvm_resources(self, request: UpdateResourcesRequest | Mapping[str, Any]) -> Any:
        req = UpdateResourcesRequest.model_validate(request)
        body = req.model_dump(exclude_none=True)
        body.pop("id", None)
        body.pop("uuid", None)
        body.pop("app_id", None)
        body.pop("instance_id", None)
        body.pop("cvm_id", None)
        body.pop("cvmId", None)
        return self.request(
            "PATCH",
            f"/cvms/{req.resolved}",
            json=body,
            headers=_confirm_finality_headers(req.confirm_finality_replacement),
        )

    def safe_update_cvm_resources(
        self, request: UpdateResourcesRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.update_cvm_resources, request)

    def update_cvm_visibility(self, request: UpdateVisibilityRequest | Mapping[str, Any]) -> Any:
        req = UpdateVisibilityRequest.model_validate(request)
        body = req.model_dump(
            include={"public_sysinfo", "public_logs", "public_tcbinfo"}, exclude_none=True
        )
        return self._loose_validate(
            self.request(
                "PATCH",
                f"/cvms/{req.resolved}",
                json=body,
                headers=_confirm_finality_headers(req.confirm_finality_replacement),
            )
        )

    def safe_update_cvm_visibility(
        self, request: UpdateVisibilityRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.update_cvm_visibility, request)

    def get_available_os_images(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> list[CvmAvailableOSImage]:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/available-os-images"))

    def safe_get_available_os_images(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_available_os_images, request)

    def update_os_image(
        self, request: UpdateOsImageRequest | Mapping[str, Any]
    ) -> InProgressResponse | None:
        req = UpdateOsImageRequest.model_validate(request)
        return self.request(
            "PATCH", f"/cvms/{req.resolved}/os-image", json={"os_image_name": req.os_image_name}
        )

    def safe_update_os_image(
        self, request: UpdateOsImageRequest | Mapping[str, Any]
    ) -> SafeResult[InProgressResponse | None]:
        return self.safe(self.update_os_image, request)

    def patch_cvm(self, request: PatchCvmRequest | Mapping[str, Any]) -> dict[str, Any]:
        req = PatchCvmRequest.model_validate(request)
        cvm_id = req.resolved
        try:
            data = self._loose_validate(
                self.request("PATCH", f"/cvms/{cvm_id}", json=req.body(), headers=req.headers())
            )
            return self._accepted_cvm_update(data)
        except ApiError as exc:
            hash_required = self._patch_cvm_hash_required(exc)
            if hash_required is not None:
                return hash_required
            raise

    def safe_patch_cvm(
        self, request: PatchCvmRequest | Mapping[str, Any]
    ) -> SafeResult[dict[str, Any]]:
        return self.safe(self.patch_cvm, request)

    def confirm_cvm_patch(
        self, request: ConfirmCvmPatchRequest | Mapping[str, Any]
    ) -> dict[str, Any]:
        req = ConfirmCvmPatchRequest.model_validate(request)
        cvm_id = req.resolved
        data = self._loose_validate(
            self.request(
                "PATCH",
                f"/cvms/{cvm_id}",
                json={},
                headers={
                    "X-Compose-Hash": req.compose_hash,
                    "X-Transaction-Hash": req.transaction_hash,
                    **_confirm_finality_headers(req.confirm_finality_replacement),
                },
            )
        )
        return self._confirmed_cvm_patch(data)

    def safe_confirm_cvm_patch(
        self, request: ConfirmCvmPatchRequest | Mapping[str, Any]
    ) -> SafeResult[dict[str, Any]]:
        return self.safe(self.confirm_cvm_patch, request)

    def get_cvm_state(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/state"))

    def safe_get_cvm_state(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.get_cvm_state, request)

    def watch_cvm_state(self, request: WatchCvmStateRequest | Mapping[str, Any]) -> Any:
        req = WatchCvmStateRequest.model_validate(request)
        retries = 0
        last_error: str | None = None
        last_transport: _WatchTransportError | None = None
        max_retries = req.max_retries

        while max_retries is None or retries <= max_retries:
            params = {
                "target": req.target,
                "interval": str(req.interval),
                "timeout": str(req.timeout),
            }
            should_retry = False
            event_type: str | None = None
            event_data: str | None = None

            def process_event(ev: str | None, data: str | None) -> Any | None:
                nonlocal last_error, should_retry
                if not ev or not data:
                    return None
                try:
                    payload = TypeAdapter(dict[str, Any]).validate_json(data)
                except Exception:
                    payload = {"error": "invalid_sse_payload", "raw": data}
                if ev == "complete":
                    if payload.get("status") == req.target:
                        return GenericObject.model_validate(payload)
                    last_error = (
                        f"complete event status {payload.get('status')!r} "
                        f"does not match target {req.target!r}"
                    )
                    should_retry = True
                    return None
                if ev == "error":
                    last_error = str(payload.get("error", "Watch stream error"))
                if ev == "timeout":
                    should_retry = True
                return None

            try:
                with self._watch_stream(req, params) as response:
                    for raw in response.iter_lines():
                        line = raw.decode() if isinstance(raw, bytes) else raw
                        line = line.strip()
                        if line.startswith("event:"):
                            maybe = process_event(event_type, event_data)
                            if maybe is not None:
                                return maybe
                            if should_retry:
                                break
                            event_type = line[6:].strip()
                            event_data = None
                        elif line.startswith("data:"):
                            event_data = line[5:].strip()
                        elif line == "":
                            maybe = process_event(event_type, event_data)
                            if maybe is not None:
                                return maybe
                            if should_retry:
                                break
                            event_type = None
                            event_data = None
                maybe = process_event(event_type, event_data)
                if maybe is not None:
                    return maybe
            except _WatchTransportError as exc:
                last_transport = exc

            retries += 1
            if max_retries is not None and retries > max_retries:
                break
            if req.retry_delay > 0:
                self._sleep(req.retry_delay)

        details = "; ".join(
            filter(None, [last_error, str(last_transport) if last_transport else None])
        )
        if not details and not should_retry:
            details = "Watch stream ended before completion"
        message = f"watch_cvm_state exceeded retries waiting for '{req.target}'"
        raise RequestError(f"{message}: {details}" if details else message) from last_transport

    def _sleep(self, seconds: float) -> None:
        time.sleep(seconds)

    def get_kms_info(self, request: KmsInfoRequest | Mapping[str, Any]) -> Any:
        req = KmsInfoRequest.model_validate(request)
        # Pinned to the node-keyed shape: {kms_id} resolves a KMS node. From API
        # version 2026-06-23 the same path resolves a contract (get_kms_contract).
        return self._loose_validate(
            self.request("GET", f"/kms/{req.kms_id}", headers={"X-Phala-Version": "2026-05-22"})
        )

    def safe_get_kms_info(self, request: KmsInfoRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.get_kms_info, request)

    def get_app_env_encrypt_pub_key(self, request: KmsPubkeyRequest | Mapping[str, Any]) -> Any:
        req = KmsPubkeyRequest.model_validate(request)
        # `kms` accepts a contract slug, a kms_type, or a kms_ node id: the
        # server resolves node-era identifiers onto their contract.
        return self._loose_validate(
            self.request(
                "GET",
                f"/kms/{req.kms}/pubkey/{req.app_id}",
            )
        )

    def safe_get_app_env_encrypt_pub_key(
        self, request: KmsPubkeyRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_app_env_encrypt_pub_key, request)

    def next_app_ids(self, request: NextAppIdsRequest | Mapping[str, Any] | None = None) -> Any:
        req = NextAppIdsRequest.model_validate(request or {})
        return self._loose_validate(
            self.get("/kms/phala/next_app_id", params={"counts": req.counts})
        )

    def safe_next_app_ids(
        self, request: NextAppIdsRequest | Mapping[str, Any] | None = None
    ) -> SafeResult[Any]:
        return self.safe(self.next_app_ids, request)

    def commit_cvm_update(
        self, request: CommitCvmUpdateRequest | Mapping[str, Any]
    ) -> CommitCvmUpdateResult:
        req = CommitCvmUpdateRequest.model_validate(request)
        body = req.model_dump(
            include={"token", "compose_hash", "transaction_hash"}, exclude_none=True
        )
        response = self.request(
            "POST",
            f"/cvms/{req.resolved}/commit-update",
            json=body,
            headers=_confirm_finality_headers(req.confirm_finality_replacement),
        )
        return CommitCvmUpdateResult.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    def safe_commit_cvm_update(
        self, request: CommitCvmUpdateRequest | Mapping[str, Any]
    ) -> SafeResult[CommitCvmUpdateResult]:
        return self.safe(self.commit_cvm_update, request)

    def get_cvm_ssh_keys(self, request: CvmIdRequest | Mapping[str, Any]) -> CvmSshKeysResponse:
        req = CvmIdRequest.model_validate(request)
        response = self.get(f"/cvms/{req.resolved}/ssh-keys")
        return CvmSshKeysResponse.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    def safe_get_cvm_ssh_keys(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmSshKeysResponse]:
        return self.safe(self.get_cvm_ssh_keys, request)

    def issue_cvm_ssh_certificate(
        self, request: IssueCvmSshCertificateRequest | Mapping[str, object]
    ) -> CvmSshCertificateResponse:
        req = IssueCvmSshCertificateRequest.model_validate(request)
        response = self.request(
            "POST",
            f"/cvms/{req.resolved}/ssh-certificates",
            json={"public_key": req.public_key},
        )
        return CvmSshCertificateResponse.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    def safe_issue_cvm_ssh_certificate(
        self, request: IssueCvmSshCertificateRequest | Mapping[str, object]
    ) -> SafeResult[CvmSshCertificateResponse]:
        return self.safe(self.issue_cvm_ssh_certificate, request)

    def get_cvm_operations(
        self, request: GetCvmOperationsRequest | Mapping[str, Any]
    ) -> CvmOperationsPage:
        req = GetCvmOperationsRequest.model_validate(request)
        data = self.get(_cvm_operations_path(req.resolved), params=req.query())
        return self._validate(CvmOperationsPage, plain(data))

    def safe_get_cvm_operations(
        self, request: GetCvmOperationsRequest | Mapping[str, Any]
    ) -> SafeResult[CvmOperationsPage]:
        return self.safe(self.get_cvm_operations, request)

    def wait_for_cvm_finality(
        self,
        cvm_id: str,
        correlation_id: str,
        *,
        timeout: float = DEFAULT_FINALITY_TIMEOUT,
        poll_interval: float = DEFAULT_FINALITY_POLL_INTERVAL,
    ) -> CvmOperation:
        """Wait until the operation completes; see the README for the errors it raises."""
        check_wait_arguments(correlation_id, timeout, poll_interval)
        deadline = time.monotonic() + timeout
        path = _cvm_operations_path(cvm_id)
        last_transient: Exception | None = None
        while True:
            if time.monotonic() >= deadline:
                raise timeout_error(correlation_id, timeout, last_transient)
            retry_after = 0.0
            operation: CvmOperation | None = None
            try:
                data = self.get(path, params={"correlation_id": correlation_id})
                operation = find_operation(data, correlation_id)
            except (ApiError, RequestError) as exc:
                if not is_transient(exc):
                    raise
                last_transient = exc
                retry_after = retry_after_seconds(exc)
            if operation is not None:
                error = terminal_error(operation)
                if error is not None:
                    raise error
                if operation.status == "completed":
                    return operation
            delay = max(poll_interval, retry_after)
            self._sleep(max(0.0, min(delay, deadline - time.monotonic())))

    def safe_wait_for_cvm_finality(
        self,
        cvm_id: str,
        correlation_id: str,
        *,
        timeout: float = DEFAULT_FINALITY_TIMEOUT,
        poll_interval: float = DEFAULT_FINALITY_POLL_INTERVAL,
    ) -> SafeResult[CvmOperation]:
        return self.safe(
            self.wait_for_cvm_finality,
            cvm_id,
            correlation_id,
            timeout=timeout,
            poll_interval=poll_interval,
        )

    def update_cvm_ssh_keys(
        self, request: UpdateCvmSshKeysRequest | Mapping[str, Any]
    ) -> CvmSshKeysResponse:
        req = UpdateCvmSshKeysRequest.model_validate(request)
        body = req.model_dump(include={"ssh_key_ids", "usernames", "apply_now"}, exclude_none=True)
        response = self.request("PUT", f"/cvms/{req.resolved}/ssh-keys", json=body)
        return CvmSshKeysResponse.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    def safe_update_cvm_ssh_keys(
        self, request: UpdateCvmSshKeysRequest | Mapping[str, Any]
    ) -> SafeResult[CvmSshKeysResponse]:
        return self.safe(self.update_cvm_ssh_keys, request)

    def revoke_current_api_token(self) -> None:
        self.request("DELETE", "/tokens/self")

    def safe_revoke_current_api_token(self) -> SafeResult[None]:
        return self.safe(self.revoke_current_api_token)

    def list_ssh_keys(self) -> Any:
        return self._loose_validate(self.get("/user/ssh-keys"))

    def safe_list_ssh_keys(self) -> SafeResult[Any]:
        return self.safe(self.list_ssh_keys)

    def import_github_profile_ssh_keys(self, request: GithubUserRequest | Mapping[str, Any]) -> Any:
        req = GithubUserRequest.model_validate(request)
        return self._loose_validate(
            self.post("/user/ssh-keys/github-profile", json=req.model_dump())
        )

    def safe_import_github_profile_ssh_keys(
        self, request: GithubUserRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.import_github_profile_ssh_keys, request)

    def create_ssh_key(self, request: CreateSshKeyRequest | Mapping[str, Any]) -> Any:
        req = CreateSshKeyRequest.model_validate(request)
        return self._loose_validate(self.post("/user/ssh-keys", json=req.model_dump()))

    def safe_create_ssh_key(
        self, request: CreateSshKeyRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.create_ssh_key, request)

    def delete_ssh_key(self, request: KeyIdRequest | Mapping[str, Any]) -> None:
        req = KeyIdRequest.model_validate(request)
        self.request("DELETE", f"/user/ssh-keys/{req.key_id}")
        return None

    def safe_delete_ssh_key(self, request: KeyIdRequest | Mapping[str, Any]) -> SafeResult[None]:
        return self.safe(self.delete_ssh_key, request)

    def sync_github_ssh_keys(self) -> Any:
        return self._loose_validate(self.post("/user/ssh-keys/github-sync", json={}))

    def safe_sync_github_ssh_keys(self) -> SafeResult[Any]:
        return self.safe(self.sync_github_ssh_keys)

    def get_cvm_status_batch(
        self, request: StatusBatchRequest | Mapping[str, Any]
    ) -> dict[str, CvmStatus]:
        req = StatusBatchRequest.model_validate(request)
        raw = self.post("/status/batch", json={"vm_uuids": req.vm_uuids})
        return {
            k: CvmStatus.model_validate(v if isinstance(v, dict) else v.model_dump())
            for k, v in raw.items()
        }

    def safe_get_cvm_status_batch(
        self, request: StatusBatchRequest | Mapping[str, Any]
    ) -> SafeResult[dict[str, CvmStatus]]:
        return self.safe(self.get_cvm_status_batch, request)

    def get_cvm_user_config(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(self.get(f"/cvms/{cvm_id}/user_config"))

    def safe_get_cvm_user_config(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_cvm_user_config, request)

    def get_cvm_annotations(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> CvmAnnotationsResponse:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return cast(CvmAnnotationsResponse, self.get(f"/cvms/{cvm_id}/annotations"))

    def safe_get_cvm_annotations(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmAnnotationsResponse]:
        return self.safe(self.get_cvm_annotations, request)

    def update_cvm_annotations(
        self, request: UpdateCvmAnnotationsRequest | Mapping[str, Any]
    ) -> CvmAnnotationsResponse:
        req = UpdateCvmAnnotationsRequest.model_validate(request)
        return cast(
            CvmAnnotationsResponse,
            self.request(
                "PUT", f"/cvms/{req.resolved}/annotations", json={"annotations": req.annotations}
            ),
        )

    def safe_update_cvm_annotations(
        self, request: UpdateCvmAnnotationsRequest | Mapping[str, Any]
    ) -> SafeResult[CvmAnnotationsResponse]:
        return self.safe(self.update_cvm_annotations, request)

    def get_cvm_init_scripts(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> CvmInitScriptsResponse:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return cast(CvmInitScriptsResponse, self.get(f"/cvms/{cvm_id}/init-scripts"))

    def safe_get_cvm_init_scripts(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmInitScriptsResponse]:
        return self.safe(self.get_cvm_init_scripts, request)

    def get_managed_init_scripts(self) -> ManagedInitScriptsResponse:
        return cast(ManagedInitScriptsResponse, self.get("/managed-init-scripts"))

    def safe_get_managed_init_scripts(self) -> SafeResult[ManagedInitScriptsResponse]:
        return self.safe(self.get_managed_init_scripts)

    def set_app_launch_token(
        self, request: SetAppLaunchTokenRequest | Mapping[str, Any]
    ) -> AppLaunchTokenResponse:
        req = SetAppLaunchTokenRequest.model_validate(request)
        body = req.model_dump(include={"launch_token"}, exclude_none=True)
        return cast(
            AppLaunchTokenResponse, self.post(f"/apps/{req.app_id}/launch-token", json=body)
        )

    def safe_set_app_launch_token(
        self, request: SetAppLaunchTokenRequest | Mapping[str, Any]
    ) -> SafeResult[AppLaunchTokenResponse]:
        return self.safe(self.set_app_launch_token, request)

    def get_app_launch_token_status(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> AppLaunchTokenStatusResponse:
        req = AppIdRequest.model_validate(request)
        return cast(
            AppLaunchTokenStatusResponse,
            self.get(f"/apps/{req.app_id}/launch-token"),
        )

    def safe_get_app_launch_token_status(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> SafeResult[AppLaunchTokenStatusResponse]:
        return self.safe(self.get_app_launch_token_status, request)

    def stage_app_launch_token(
        self, request: StageAppLaunchTokenRequest | Mapping[str, Any]
    ) -> StageAppLaunchTokenResponse:
        req = StageAppLaunchTokenRequest.model_validate(request)
        return cast(
            StageAppLaunchTokenResponse,
            self.post(
                f"/apps/{req.app_id}/launch-token/stage",
                json={"target": req.target, "dry_run": req.dry_run},
            ),
        )

    def safe_stage_app_launch_token(
        self, request: StageAppLaunchTokenRequest | Mapping[str, Any]
    ) -> SafeResult[StageAppLaunchTokenResponse]:
        return self.safe(self.stage_app_launch_token, request)

    def cancel_app_launch_token_change(self, request: AppIdRequest | Mapping[str, Any]) -> None:
        req = AppIdRequest.model_validate(request)
        self.request("POST", f"/apps/{req.app_id}/launch-token/cancel", json={})

    def safe_cancel_app_launch_token_change(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> SafeResult[None]:
        return self.safe(self.cancel_app_launch_token_change, request)

    def refresh_cvm_instance_id(
        self, request: RefreshCvmInstanceIdRequest | Mapping[str, Any]
    ) -> Any:
        req = RefreshCvmInstanceIdRequest.model_validate(request)
        body = {"overwrite": req.overwrite, "dry_run": req.dry_run}
        return self._loose_validate(
            self.request("PATCH", f"/cvms/{req.resolved}/instance-id", json=body)
        )

    def safe_refresh_cvm_instance_id(
        self, request: RefreshCvmInstanceIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.refresh_cvm_instance_id, request)

    def refresh_cvm_instance_ids(
        self, request: RefreshCvmInstanceIdsRequest | Mapping[str, Any]
    ) -> Any:
        req = RefreshCvmInstanceIdsRequest.model_validate(request)
        return self._loose_validate(
            self.request("PATCH", "/cvms/instance-ids", json=req.model_dump(exclude_none=True))
        )

    def safe_refresh_cvm_instance_ids(
        self, request: RefreshCvmInstanceIdsRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.refresh_cvm_instance_ids, request)

    def replicate_cvm(self, request: ReplicateCvmRequest | Mapping[str, Any]) -> Any:
        req = ReplicateCvmRequest.model_validate(request)
        return self._loose_validate(
            self.post(f"/cvms/{req.resolved}/replicas", json=_replica_body(req))
        )

    def safe_replicate_cvm(
        self, request: ReplicateCvmRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.replicate_cvm, request)

    def get_app_list(self, request: Mapping[str, Any] | None = None) -> Any:
        return self._loose_validate(self.get("/apps", params=dict(request or {})))

    def safe_get_app_list(self, request: Mapping[str, Any] | None = None) -> SafeResult[Any]:
        return self.safe(self.get_app_list, request)

    def get_app_info(self, request: AppIdRequest | Mapping[str, Any]) -> Any:
        req = AppIdRequest.model_validate(request)
        return self._loose_validate(self.get(f"/apps/{req.app_id}"))

    def safe_get_app_info(self, request: AppIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.get_app_info, request)

    def get_app_cvms(self, request: AppIdRequest | Mapping[str, Any]) -> Any:
        req = AppIdRequest.model_validate(request)
        return self._loose_validate(self.get(f"/apps/{req.app_id}/cvms"))

    def safe_get_app_cvms(self, request: AppIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return self.safe(self.get_app_cvms, request)

    def create_app_instance(self, request: CreateAppInstanceRequest | Mapping[str, Any]) -> Any:
        req = CreateAppInstanceRequest.model_validate(request)
        body = {
            "name": req.name,
            **({"node": req.node} if req.node is not None else {}),
            "docker_compose_file": req.docker_compose_file,
            "pre_launch_script": req.pre_launch_script,
            "encrypted_env": req.encrypted_env,
            "compose_hash": req.compose_hash,
            "token": req.token,
            "transaction_hash": req.transaction_hash,
            "os_image": req.os_image,
            "kms_urls": req.kms_urls,
            "gateway_urls": req.gateway_urls,
        }
        return self._validate(ReplicaVM, self.post(f"/apps/{req.app_id}/instances", json=body))

    def safe_create_app_instance(
        self, request: CreateAppInstanceRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.create_app_instance, request)

    def get_app_revisions(self, request: AppRevisionsRequest | Mapping[str, Any]) -> Any:
        req = AppRevisionsRequest.model_validate(request)
        params = {"page": req.page, "page_size": req.page_size}
        params = {k: v for k, v in params.items() if v is not None}
        return self._loose_validate(
            self.get(f"/apps/{req.app_id}/revisions", params=params or None)
        )

    def safe_get_app_revisions(
        self, request: AppRevisionsRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_app_revisions, request)

    def get_app_revision_detail(self, request: AppRevisionDetailRequest | Mapping[str, Any]) -> Any:
        req = AppRevisionDetailRequest.model_validate(request)
        params = None
        if req.raw_compose_file is not None:
            params = {"raw_compose_file": req.raw_compose_file}
        return self._loose_validate(
            self.get(f"/apps/{req.app_id}/revisions/{req.revision_id}", params=params)
        )

    def safe_get_app_revision_detail(
        self, request: AppRevisionDetailRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_app_revision_detail, request)

    def get_app_filter_options(self) -> Any:
        return self._loose_validate(self.get("/apps/filter-options"))

    def safe_get_app_filter_options(self) -> SafeResult[Any]:
        return self.safe(self.get_app_filter_options)

    def get_app_attestation(self, request: AppIdRequest | Mapping[str, Any]) -> Any:
        req = AppIdRequest.model_validate(request)
        return self._loose_validate(self.get(f"/apps/{req.app_id}/attestations"))

    def safe_get_app_attestation(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_app_attestation, request)

    def get_kms_on_chain_detail(self, request: KmsOnChainDetailRequest | Mapping[str, Any]) -> Any:
        req = KmsOnChainDetailRequest.model_validate(request)
        return self._loose_validate(self.get(f"/kms/on-chain/{req.chain}"))

    def safe_get_kms_on_chain_detail(
        self, request: KmsOnChainDetailRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_kms_on_chain_detail, request)

    def get_os_images(self, request: GetOsImagesRequest | Mapping[str, Any] | None = None) -> Any:
        req = GetOsImagesRequest.model_validate(request or {})
        params = req.model_dump(exclude_none=True)
        return self._loose_validate(self.get("/os-images", params=params or None))

    def safe_get_os_images(
        self, request: GetOsImagesRequest | Mapping[str, Any] | None = None
    ) -> SafeResult[Any]:
        return self.safe(self.get_os_images, request)

    def get_app_device_allowlist(
        self, request: GetAppDeviceAllowlistRequest | Mapping[str, Any]
    ) -> Any:
        req = GetAppDeviceAllowlistRequest.model_validate(request)
        return self._loose_validate(self.get(f"/apps/{req.app_id}/device-allowlist"))

    def safe_get_app_device_allowlist(
        self, request: GetAppDeviceAllowlistRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.get_app_device_allowlist, request)

    def check_cvm_is_allowed(self, request: CheckCvmIsAllowedRequest | Mapping[str, Any]) -> Any:
        req = CheckCvmIsAllowedRequest.model_validate(request)
        body = req.model_dump(exclude={"cvm_id"}, exclude_none=True)
        return self._loose_validate(self.post(f"/cvms/{req.cvm_id}/is-allowed", json=body))

    def safe_check_cvm_is_allowed(
        self, request: CheckCvmIsAllowedRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.check_cvm_is_allowed, request)

    def check_app_is_allowed(self, request: CheckAppIsAllowedRequest | Mapping[str, Any]) -> Any:
        req = CheckAppIsAllowedRequest.model_validate(request)
        body = req.model_dump(exclude={"app_id"}, exclude_none=True)
        return self._loose_validate(self.post(f"/apps/{req.app_id}/is-allowed", json=body))

    def safe_check_app_is_allowed(
        self, request: CheckAppIsAllowedRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.check_app_is_allowed, request)

    def check_app_cvms_is_allowed(
        self, request: CheckAppCvmsIsAllowedRequest | Mapping[str, Any]
    ) -> Any:
        req = CheckAppCvmsIsAllowedRequest.model_validate(request)
        return self._loose_validate(self.post(f"/apps/{req.app_id}/cvms/is-allowed", json={}))

    def safe_check_app_cvms_is_allowed(
        self, request: CheckAppCvmsIsAllowedRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return self.safe(self.check_app_cvms_is_allowed, request)

    def _logs_api_get(self, path: str) -> Any:
        headers = self.config.merged_headers(_logs_api_headers(path))
        response = self._client.get(path, headers=headers, follow_redirects=False)
        if not response.is_success:
            raise self._to_api_error(response)
        return response.json()

    def fetch_cvm_logs(
        self,
        cvm_id: str,
        source: CvmLogSource,
        *,
        tail: int | str | None = None,
        since: str | int | None = None,
        until: str | int | None = None,
        timestamps: bool = False,
        ansi: bool = False,
        format: CvmLogFormat | None = None,
        log_http: httpx.Client | None = None,
    ) -> str | list[CvmLogEntry]:
        return _fetch_cvm_logs(
            api_get=self._logs_api_get,
            log_http=log_http,
            cvm_id=cvm_id,
            source=source,
            tail=tail,
            since=since,
            until=until,
            timestamps=timestamps,
            ansi=ansi,
            format=format,
            user_agent=self.config.merged_headers().get("User-Agent"),
        )

    def follow_cvm_logs(
        self,
        cvm_id: str,
        source: CvmLogSource,
        *,
        tail: int | str | None = None,
        since: str | int | None = None,
        until: str | int | None = None,
        timestamps: bool = False,
        ansi: bool = False,
        format: CvmLogFormat | None = None,
        log_http: httpx.Client | None = None,
    ) -> LogFollowIterator[str | CvmLogEntry]:
        return _follow_cvm_logs(
            api_get=self._logs_api_get,
            log_http=log_http,
            cvm_id=cvm_id,
            source=source,
            tail=tail,
            since=since,
            until=until,
            timestamps=timestamps,
            ansi=ansi,
            format=format,
            user_agent=self.config.merged_headers().get("User-Agent"),
        )


class AsyncPhalaCloud(_AsyncBase, _ExtMixin):
    @asynccontextmanager
    async def _watch_stream(
        self, req: WatchCvmStateRequest, params: Mapping[str, str]
    ) -> AsyncIterator[httpx.Response]:
        path = f"/cvms/{req.resolved}/state"
        headers = self.config.merged_headers(
            {"Accept": "text/event-stream", "Cache-Control": "no-cache"}
        )
        timeout = httpx.Timeout(
            connect=self._client.timeout.connect,
            read=req.timeout + req.interval + 5,
            write=self._client.timeout.write,
            pool=self._client.timeout.pool,
        )
        try:
            async with self._client.stream(
                "GET", path, follow_redirects=False, params=params, headers=headers, timeout=timeout
            ) as response:
                if not response.is_success:
                    await response.aread()
                    self._decode_or_raise(response)
                yield response
        except (httpx.NetworkError, httpx.TimeoutException, httpx.RemoteProtocolError) as exc:
            if _is_certificate_error(exc):
                raise RequestError(str(exc)) from exc
            raise _WatchTransportError(str(exc)) from exc
        except httpx.HTTPError as exc:
            raise RequestError(str(exc)) from exc

    async def request(self, method: str, path: str, **kwargs: Any) -> Any:
        data = await super().request(method, path, **kwargs)
        version = (kwargs.get("headers") or {}).get("X-Phala-Version", self.config.version)
        model = self._model_for_response(method, self._normalize_path(path), version)
        return self._validate_by_model(model, data)

    async def get(self, path: str, *, params: Mapping[str, Any] | None = None) -> Any:
        return await self.request("GET", path, params=params)

    async def post(
        self,
        path: str,
        *,
        json: Any | None = None,
        content: Any | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> Any:
        return await self.request("POST", path, json=json, content=content, headers=headers)

    async def list_all_instance_type_families(self) -> Any:
        return await self.get("/instance-types")

    async def safe_list_all_instance_type_families(self) -> SafeResult[Any]:
        return await self.safe(self.list_all_instance_type_families)

    async def list_family_instance_types(self, request: FamilyRequest | Mapping[str, Any]) -> Any:
        req = FamilyRequest.model_validate(request)
        return self._loose_validate(await self.get(f"/instance-types/{req.family}"))

    async def safe_list_family_instance_types(
        self, request: FamilyRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.list_family_instance_types, request)

    async def list_workspaces(self, request: Mapping[str, Any] | None = None) -> Any:
        return self._loose_validate(await self.get("/workspaces", params=dict(request or {})))

    async def safe_list_workspaces(
        self, request: Mapping[str, Any] | None = None
    ) -> SafeResult[Any]:
        return await self.safe(self.list_workspaces, request)

    async def get_workspace(self, request: str | TeamSlugRequest | Mapping[str, Any]) -> Any:
        if isinstance(request, str):
            team_slug = request
        else:
            team_slug = TeamSlugRequest.model_validate(request).team_slug
        return self._loose_validate(await self.get(f"/workspaces/{team_slug}"))

    async def safe_get_workspace(
        self, request: str | TeamSlugRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_workspace, request)

    async def get_workspace_nodes(self, request: WorkspaceNodesRequest | Mapping[str, Any]) -> Any:
        req = WorkspaceNodesRequest.model_validate(request)
        params = {"page": req.page, "page_size": req.page_size}
        params = {k: v for k, v in params.items() if v is not None}
        return self._loose_validate(
            await self.get(f"/workspaces/{req.team_slug}/nodes", params=params or None)
        )

    async def safe_get_workspace_nodes(
        self, request: WorkspaceNodesRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_workspace_nodes, request)

    async def get_workspace_quotas(self, request: str | TeamSlugRequest | Mapping[str, Any]) -> Any:
        if isinstance(request, str):
            team_slug = request
        else:
            team_slug = TeamSlugRequest.model_validate(request).team_slug
        return self._loose_validate(await self.get(f"/workspaces/{team_slug}/quotas"))

    async def safe_get_workspace_quotas(
        self, request: str | TeamSlugRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_workspace_quotas, request)

    async def get_cvm_info(self, request: CvmIdRequest | Mapping[str, Any]) -> CvmInfoResult:
        req = GetCvmInfoRequest.model_validate(request, from_attributes=True)
        params = {} if req.include_compose is None else {"include_compose": req.include_compose}
        return self._loose_validate(await self.get(f"/cvms/{req.resolved}", params=params or None))

    async def safe_get_cvm_info(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmInfoResult]:
        return await self.safe(self.get_cvm_info, request)

    async def get_cvm_gpu_status(self, request: CvmIdRequest | Mapping[str, Any]) -> CvmGpuStatus:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return await self.get(f"/cvms/{cvm_id}/gpu-status")

    async def safe_get_cvm_gpu_status(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmGpuStatus]:
        return await self.safe(self.get_cvm_gpu_status, request)

    async def provision_cvm(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> ProvisionCvmResponse:
        """Prepare a CVM creation (phase 1 of the two-phase create).

        POSTs the provision payload to /cvms and returns app_id, compose_hash,
        the env-encryption pubkey, and a one-time commit token. The legacy
        POST /cvms/provision endpoint remains available but is deprecated.
        """
        body = _cvm_creation_body(request)
        if "compose_file" in body:
            cf = dict(body["compose_file"])
            cf.setdefault("name", "")
            body["compose_file"] = cf
        # Bypass path-based response dispatch: POST /cvms maps to the commit
        # response model, but this call returns a provision response.
        data = await _AsyncBase.request(self, "POST", "/cvms", json=body)
        return ProvisionCvmResponse.model_validate(data)

    async def safe_provision_cvm(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> SafeResult[ProvisionCvmResponse]:
        return await self.safe(self.provision_cvm, request)

    async def commit_cvm_provision(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> CommitCvmProvisionResult:
        """Commit a provisioned CVM, creating the actual instance.

        Pass the token from provision_cvm (preferred), or app_id + compose_hash
        for the legacy commit. This endpoint is idempotent: submitting the same
        app_id + compose_hash again returns the existing CVM. A different
        compose_hash for the same app_id raises ResourceError with error_code
        CVM_APP_ID_CONFLICT (409).
        """
        try:
            return cast(
                CommitCvmProvisionResult, await self.post("/cvms", json=_cvm_creation_body(request))
            )
        except ApiError as error:
            if payment_error := _gpu_rental_payment_error(error):
                raise payment_error from error
            raise

    async def safe_commit_cvm_provision(
        self, request: CvmCreationRequest | Mapping[str, Any]
    ) -> SafeResult[CommitCvmProvisionResult]:
        return await self.safe(self.commit_cvm_provision, request)

    async def get_gpu_rental_stage_status(self, poll_url: str) -> GpuRentalStageStatus:
        """Read the status at the payment challenge's relative poll URL."""
        request, token = _gpu_rental_poll_request(
            self._client.base_url, poll_url, self.config.version
        )
        try:
            response = await self._client.send(request, auth=None, follow_redirects=False)
        except httpx.HTTPError as exc:
            transport_error = RequestError(_redact_gpu_rental_stage_text(str(exc), token))
        else:
            return _decode_gpu_rental_stage_status(self._decode_or_raise, response, token)
        # The original transport error includes the token-bearing request.
        raise transport_error

    async def get_cvm_compose_file(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/compose_file"))

    async def safe_get_cvm_compose_file(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_compose_file, request)

    async def provision_cvm_compose_file_update(
        self, request: Mapping[str, Any]
    ) -> ProvisionCvmComposeFileUpdateResult:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        body = dict(req.get("app_compose") or {})
        if "update_env_vars" in req:
            body["update_env_vars"] = req["update_env_vars"]
        # confirm_data_wipe confirms turning on docker_cleanup, runtime_tmpfs or
        # requirements.ephemeral_data_disk, which erase data on every boot.
        if "confirm_data_wipe" in req:
            body["confirm_data_wipe"] = req["confirm_data_wipe"]
        return self._validate(
            ProvisionCvmComposeFileUpdateResult,
            await self.post(f"/cvms/{cvm_id}/compose_file/provision", json=body),
        )

    async def safe_provision_cvm_compose_file_update(
        self, request: Mapping[str, Any]
    ) -> SafeResult[ProvisionCvmComposeFileUpdateResult]:
        return await self.safe(self.provision_cvm_compose_file_update, request)

    async def commit_cvm_compose_file_update(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        body = {
            "compose_hash": req.get("compose_hash"),
            "encrypted_env": req.get("encrypted_env"),
            "env_keys": req.get("env_keys"),
            "update_env_vars": req.get("update_env_vars"),
        }
        if req.get("transaction_hash") is not None:
            body["transaction_hash"] = req["transaction_hash"]
        return self._loose_validate(
            await self.request(
                "PATCH",
                f"/cvms/{cvm_id}/compose_file",
                json=body,
                headers=_confirm_finality_headers(req.get("confirm_finality_replacement")),
            )
        )

    async def safe_commit_cvm_compose_file_update(
        self, request: Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.commit_cvm_compose_file_update, request)

    async def update_cvm_envs(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        body = {
            "encrypted_env": req.get("encrypted_env"),
            "env_keys": req.get("env_keys"),
            "compose_hash": req.get("compose_hash"),
            "transaction_hash": req.get("transaction_hash"),
        }
        try:
            return self._loose_validate(
                await self.request(
                    "PATCH",
                    f"/cvms/{cvm_id}/envs",
                    json=body,
                    headers=_confirm_finality_headers(req.get("confirm_finality_replacement")),
                )
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    async def safe_update_cvm_envs(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.update_cvm_envs, request)

    async def update_docker_compose(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        headers: dict[str, str] = {"Content-Type": "text/yaml"}
        if req.get("compose_hash"):
            headers["X-Compose-Hash"] = str(req["compose_hash"])
        if req.get("transaction_hash"):
            headers["X-Transaction-Hash"] = str(req["transaction_hash"])
        headers.update(_confirm_finality_headers(req.get("confirm_finality_replacement")))
        try:
            return self._loose_validate(
                await self.request(
                    "PATCH",
                    f"/cvms/{cvm_id}/docker-compose",
                    content=str(req.get("docker_compose_file", "")),
                    headers=headers,
                ),
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    async def safe_update_docker_compose(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.update_docker_compose, request)

    async def update_pre_launch_script(self, request: Mapping[str, Any]) -> Any:
        req = dict(request)
        cvm_id = CvmIdRequest.model_validate(req).resolved
        headers: dict[str, str] = {"Content-Type": "text/plain"}
        if req.get("compose_hash"):
            headers["X-Compose-Hash"] = str(req["compose_hash"])
        if req.get("transaction_hash"):
            headers["X-Transaction-Hash"] = str(req["transaction_hash"])
        headers.update(_confirm_finality_headers(req.get("confirm_finality_replacement")))
        try:
            return self._loose_validate(
                await self.request(
                    "PATCH",
                    f"/cvms/{cvm_id}/pre-launch-script",
                    content=str(req.get("pre_launch_script", "")),
                    headers=headers,
                ),
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    async def safe_update_pre_launch_script(self, request: Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.update_pre_launch_script, request)

    async def get_cvm_pre_launch_script(self, request: CvmIdRequest | Mapping[str, Any]) -> str:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return str(await self.get(f"/cvms/{cvm_id}/pre-launch-script"))

    async def safe_get_cvm_pre_launch_script(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[str]:
        return await self.safe(self.get_cvm_pre_launch_script, request)

    async def get_pre_launch_script_upgrade_status(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> PreLaunchScriptUpgradeStatus:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return cast(
            PreLaunchScriptUpgradeStatus,
            self._loose_validate(
                await self.get(f"/cvms/{cvm_id}/pre-launch-script/upgrade-status")
            ),
        )

    async def safe_get_pre_launch_script_upgrade_status(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[PreLaunchScriptUpgradeStatus]:
        return await self.safe(self.get_pre_launch_script_upgrade_status, request)

    async def upgrade_pre_launch_script(
        self, request: UpgradePreLaunchScriptRequest | Mapping[str, Any]
    ) -> Any:
        req = UpgradePreLaunchScriptRequest.model_validate(request)
        try:
            return self._loose_validate(
                await self.request(
                    "POST",
                    f"/cvms/{req.resolved}/pre-launch-script/upgrade-to-latest-official",
                    headers=_upgrade_pre_launch_script_headers(req),
                ),
            )
        except Exception as exc:
            fields = self._extract_465_fields(exc)
            if fields is not None:
                return self._loose_validate({"status": "precondition_required", **fields})
            raise

    async def safe_upgrade_pre_launch_script(
        self, request: UpgradePreLaunchScriptRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.upgrade_pre_launch_script, request)

    async def start_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.post(f"/cvms/{cvm_id}/start"))

    async def safe_start_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.start_cvm, request)

    async def stop_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.post(f"/cvms/{cvm_id}/stop"))

    async def safe_stop_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.stop_cvm, request)

    async def shutdown_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.post(f"/cvms/{cvm_id}/shutdown"))

    async def safe_shutdown_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.shutdown_cvm, request)

    async def restart_cvm(self, request: RestartCvmRequest | Mapping[str, Any]) -> Any:
        req = RestartCvmRequest.model_validate(request)
        return self._loose_validate(
            await self.post(f"/cvms/{req.resolved}/restart", json={"force": req.force})
        )

    async def safe_restart_cvm(
        self, request: RestartCvmRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.restart_cvm, request)

    async def delete_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> None:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        await self.request("DELETE", f"/cvms/{cvm_id}")
        return None

    async def safe_delete_cvm(self, request: CvmIdRequest | Mapping[str, Any]) -> SafeResult[None]:
        return await self.safe(self.delete_cvm, request)

    async def get_cvm_stats(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/stats"))

    async def safe_get_cvm_stats(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_stats, request)

    async def get_cvm_network(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/network"))

    async def safe_get_cvm_network(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_network, request)

    async def get_cvm_docker_compose(self, request: CvmIdRequest | Mapping[str, Any]) -> str:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return str(await self.get(f"/cvms/{cvm_id}/docker-compose.yml"))

    async def safe_get_cvm_docker_compose(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[str]:
        return await self.safe(self.get_cvm_docker_compose, request)

    async def get_cvm_containers_stats(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/composition"))

    async def safe_get_cvm_containers_stats(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_containers_stats, request)

    async def get_cvm_attestation(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/attestation"))

    async def safe_get_cvm_attestation(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_attestation, request)

    async def update_cvm_resources(
        self, request: UpdateResourcesRequest | Mapping[str, Any]
    ) -> Any:
        req = UpdateResourcesRequest.model_validate(request)
        body = req.model_dump(exclude_none=True)
        for k in ["id", "uuid", "app_id", "instance_id", "cvm_id", "cvmId"]:
            body.pop(k, None)
        return await self.request(
            "PATCH",
            f"/cvms/{req.resolved}",
            json=body,
            headers=_confirm_finality_headers(req.confirm_finality_replacement),
        )

    async def safe_update_cvm_resources(
        self, request: UpdateResourcesRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.update_cvm_resources, request)

    async def update_cvm_visibility(
        self, request: UpdateVisibilityRequest | Mapping[str, Any]
    ) -> Any:
        req = UpdateVisibilityRequest.model_validate(request)
        body = req.model_dump(
            include={"public_sysinfo", "public_logs", "public_tcbinfo"}, exclude_none=True
        )
        return self._loose_validate(
            await self.request(
                "PATCH",
                f"/cvms/{req.resolved}",
                json=body,
                headers=_confirm_finality_headers(req.confirm_finality_replacement),
            )
        )

    async def safe_update_cvm_visibility(
        self, request: UpdateVisibilityRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.update_cvm_visibility, request)

    async def get_available_os_images(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> list[CvmAvailableOSImage]:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/available-os-images"))

    async def safe_get_available_os_images(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_available_os_images, request)

    async def update_os_image(
        self, request: UpdateOsImageRequest | Mapping[str, Any]
    ) -> InProgressResponse | None:
        req = UpdateOsImageRequest.model_validate(request)
        return await self.request(
            "PATCH", f"/cvms/{req.resolved}/os-image", json={"os_image_name": req.os_image_name}
        )

    async def safe_update_os_image(
        self, request: UpdateOsImageRequest | Mapping[str, Any]
    ) -> SafeResult[InProgressResponse | None]:
        return await self.safe(self.update_os_image, request)

    async def patch_cvm(self, request: PatchCvmRequest | Mapping[str, Any]) -> dict[str, Any]:
        req = PatchCvmRequest.model_validate(request)
        cvm_id = req.resolved
        try:
            data = self._loose_validate(
                await self.request(
                    "PATCH", f"/cvms/{cvm_id}", json=req.body(), headers=req.headers()
                )
            )
            return self._accepted_cvm_update(data)
        except ApiError as exc:
            hash_required = self._patch_cvm_hash_required(exc)
            if hash_required is not None:
                return hash_required
            raise

    async def safe_patch_cvm(
        self, request: PatchCvmRequest | Mapping[str, Any]
    ) -> SafeResult[dict[str, Any]]:
        return await self.safe(self.patch_cvm, request)

    async def confirm_cvm_patch(
        self, request: ConfirmCvmPatchRequest | Mapping[str, Any]
    ) -> dict[str, Any]:
        req = ConfirmCvmPatchRequest.model_validate(request)
        cvm_id = req.resolved
        data = self._loose_validate(
            await self.request(
                "PATCH",
                f"/cvms/{cvm_id}",
                json={},
                headers={
                    "X-Compose-Hash": req.compose_hash,
                    "X-Transaction-Hash": req.transaction_hash,
                    **_confirm_finality_headers(req.confirm_finality_replacement),
                },
            )
        )
        return self._confirmed_cvm_patch(data)

    async def safe_confirm_cvm_patch(
        self, request: ConfirmCvmPatchRequest | Mapping[str, Any]
    ) -> SafeResult[dict[str, Any]]:
        return await self.safe(self.confirm_cvm_patch, request)

    async def get_cvm_state(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/state"))

    async def safe_get_cvm_state(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_state, request)

    async def watch_cvm_state(self, request: WatchCvmStateRequest | Mapping[str, Any]) -> Any:
        req = WatchCvmStateRequest.model_validate(request)
        retries = 0
        last_error: str | None = None
        last_transport: _WatchTransportError | None = None
        max_retries = req.max_retries

        while max_retries is None or retries <= max_retries:
            params = {
                "target": req.target,
                "interval": str(req.interval),
                "timeout": str(req.timeout),
            }
            should_retry = False
            event_type: str | None = None
            event_data: str | None = None

            def process_event(ev: str | None, data: str | None) -> Any | None:
                nonlocal last_error, should_retry
                if not ev or not data:
                    return None
                try:
                    payload = TypeAdapter(dict[str, Any]).validate_json(data)
                except Exception:
                    payload = {"error": "invalid_sse_payload", "raw": data}
                if ev == "complete":
                    if payload.get("status") == req.target:
                        return GenericObject.model_validate(payload)
                    last_error = (
                        f"complete event status {payload.get('status')!r} "
                        f"does not match target {req.target!r}"
                    )
                    should_retry = True
                    return None
                if ev == "error":
                    last_error = str(payload.get("error", "Watch stream error"))
                if ev == "timeout":
                    should_retry = True
                return None

            try:
                async with self._watch_stream(req, params) as response:
                    async for line in response.aiter_lines():
                        line = line.strip()
                        if line.startswith("event:"):
                            maybe = process_event(event_type, event_data)
                            if maybe is not None:
                                return maybe
                            if should_retry:
                                break
                            event_type = line[6:].strip()
                            event_data = None
                        elif line.startswith("data:"):
                            event_data = line[5:].strip()
                        elif line == "":
                            maybe = process_event(event_type, event_data)
                            if maybe is not None:
                                return maybe
                            if should_retry:
                                break
                            event_type = None
                            event_data = None
                maybe = process_event(event_type, event_data)
                if maybe is not None:
                    return maybe
            except _WatchTransportError as exc:
                last_transport = exc

            retries += 1
            if max_retries is not None and retries > max_retries:
                break
            if req.retry_delay > 0:
                await self._sleep(req.retry_delay)

        details = "; ".join(
            filter(None, [last_error, str(last_transport) if last_transport else None])
        )
        if not details and not should_retry:
            details = "Watch stream ended before completion"
        message = f"watch_cvm_state exceeded retries waiting for '{req.target}'"
        raise RequestError(f"{message}: {details}" if details else message) from last_transport

    async def _sleep(self, seconds: float) -> None:
        await asyncio.sleep(seconds)

    async def get_kms_info(self, request: KmsInfoRequest | Mapping[str, Any]) -> Any:
        req = KmsInfoRequest.model_validate(request)
        # Pinned to the node-keyed shape: {kms_id} resolves a KMS node. From API
        # version 2026-06-23 the same path resolves a contract (get_kms_contract).
        return self._loose_validate(
            await self.request(
                "GET", f"/kms/{req.kms_id}", headers={"X-Phala-Version": "2026-05-22"}
            )
        )

    async def safe_get_kms_info(
        self, request: KmsInfoRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_kms_info, request)

    async def get_app_env_encrypt_pub_key(
        self, request: KmsPubkeyRequest | Mapping[str, Any]
    ) -> Any:
        req = KmsPubkeyRequest.model_validate(request)
        # `kms` accepts a contract slug, a kms_type, or a kms_ node id: the
        # server resolves node-era identifiers onto their contract.
        return self._loose_validate(
            await self.request(
                "GET",
                f"/kms/{req.kms}/pubkey/{req.app_id}",
            )
        )

    async def safe_get_app_env_encrypt_pub_key(
        self, request: KmsPubkeyRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_app_env_encrypt_pub_key, request)

    async def next_app_ids(
        self, request: NextAppIdsRequest | Mapping[str, Any] | None = None
    ) -> Any:
        req = NextAppIdsRequest.model_validate(request or {})
        return self._loose_validate(
            await self.get("/kms/phala/next_app_id", params={"counts": req.counts})
        )

    async def safe_next_app_ids(
        self, request: NextAppIdsRequest | Mapping[str, Any] | None = None
    ) -> SafeResult[Any]:
        return await self.safe(self.next_app_ids, request)

    async def commit_cvm_update(
        self, request: CommitCvmUpdateRequest | Mapping[str, Any]
    ) -> CommitCvmUpdateResult:
        req = CommitCvmUpdateRequest.model_validate(request)
        body = req.model_dump(
            include={"token", "compose_hash", "transaction_hash"}, exclude_none=True
        )
        response = await self.request(
            "POST",
            f"/cvms/{req.resolved}/commit-update",
            json=body,
            headers=_confirm_finality_headers(req.confirm_finality_replacement),
        )
        return CommitCvmUpdateResult.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    async def safe_commit_cvm_update(
        self, request: CommitCvmUpdateRequest | Mapping[str, Any]
    ) -> SafeResult[CommitCvmUpdateResult]:
        return await self.safe(self.commit_cvm_update, request)

    async def get_cvm_ssh_keys(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> CvmSshKeysResponse:
        req = CvmIdRequest.model_validate(request)
        response = await self.get(f"/cvms/{req.resolved}/ssh-keys")
        return CvmSshKeysResponse.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    async def safe_get_cvm_ssh_keys(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmSshKeysResponse]:
        return await self.safe(self.get_cvm_ssh_keys, request)

    async def issue_cvm_ssh_certificate(
        self, request: IssueCvmSshCertificateRequest | Mapping[str, object]
    ) -> CvmSshCertificateResponse:
        req = IssueCvmSshCertificateRequest.model_validate(request)
        response = await self.request(
            "POST",
            f"/cvms/{req.resolved}/ssh-certificates",
            json={"public_key": req.public_key},
        )
        return CvmSshCertificateResponse.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    async def safe_issue_cvm_ssh_certificate(
        self, request: IssueCvmSshCertificateRequest | Mapping[str, object]
    ) -> SafeResult[CvmSshCertificateResponse]:
        return await self.safe(self.issue_cvm_ssh_certificate, request)

    async def get_cvm_operations(
        self, request: GetCvmOperationsRequest | Mapping[str, Any]
    ) -> CvmOperationsPage:
        req = GetCvmOperationsRequest.model_validate(request)
        data = await self.get(_cvm_operations_path(req.resolved), params=req.query())
        return self._validate(CvmOperationsPage, plain(data))

    async def safe_get_cvm_operations(
        self, request: GetCvmOperationsRequest | Mapping[str, Any]
    ) -> SafeResult[CvmOperationsPage]:
        return await self.safe(self.get_cvm_operations, request)

    async def wait_for_cvm_finality(
        self,
        cvm_id: str,
        correlation_id: str,
        *,
        timeout: float = DEFAULT_FINALITY_TIMEOUT,
        poll_interval: float = DEFAULT_FINALITY_POLL_INTERVAL,
    ) -> CvmOperation:
        """Wait until the operation completes; see the README for the errors it raises."""
        check_wait_arguments(correlation_id, timeout, poll_interval)
        deadline = time.monotonic() + timeout
        path = _cvm_operations_path(cvm_id)
        last_transient: Exception | None = None
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise timeout_error(correlation_id, timeout, last_transient)
            retry_after = 0.0
            operation: CvmOperation | None = None
            try:
                # The deadline also bounds a request that is still in flight.
                data = await asyncio.wait_for(
                    self.get(path, params={"correlation_id": correlation_id}), remaining
                )
                operation = find_operation(data, correlation_id)
            except asyncio.TimeoutError:
                raise timeout_error(correlation_id, timeout, last_transient) from None
            except (ApiError, RequestError) as exc:
                if not is_transient(exc):
                    raise
                last_transient = exc
                retry_after = retry_after_seconds(exc)
            if operation is not None:
                error = terminal_error(operation)
                if error is not None:
                    raise error
                if operation.status == "completed":
                    return operation
            delay = max(poll_interval, retry_after)
            await self._sleep(max(0.0, min(delay, deadline - time.monotonic())))

    async def safe_wait_for_cvm_finality(
        self,
        cvm_id: str,
        correlation_id: str,
        *,
        timeout: float = DEFAULT_FINALITY_TIMEOUT,
        poll_interval: float = DEFAULT_FINALITY_POLL_INTERVAL,
    ) -> SafeResult[CvmOperation]:
        return await self.safe(
            self.wait_for_cvm_finality,
            cvm_id,
            correlation_id,
            timeout=timeout,
            poll_interval=poll_interval,
        )

    async def update_cvm_ssh_keys(
        self, request: UpdateCvmSshKeysRequest | Mapping[str, Any]
    ) -> CvmSshKeysResponse:
        req = UpdateCvmSshKeysRequest.model_validate(request)
        body = req.model_dump(include={"ssh_key_ids", "usernames", "apply_now"}, exclude_none=True)
        response = await self.request("PUT", f"/cvms/{req.resolved}/ssh-keys", json=body)
        return CvmSshKeysResponse.model_validate(
            response.model_dump() if isinstance(response, BaseModel) else response
        )

    async def safe_update_cvm_ssh_keys(
        self, request: UpdateCvmSshKeysRequest | Mapping[str, Any]
    ) -> SafeResult[CvmSshKeysResponse]:
        return await self.safe(self.update_cvm_ssh_keys, request)

    async def revoke_current_api_token(self) -> None:
        await self.request("DELETE", "/tokens/self")

    async def safe_revoke_current_api_token(self) -> SafeResult[None]:
        return await self.safe(self.revoke_current_api_token)

    async def list_ssh_keys(self) -> Any:
        return self._loose_validate(await self.get("/user/ssh-keys"))

    async def safe_list_ssh_keys(self) -> SafeResult[Any]:
        return await self.safe(self.list_ssh_keys)

    async def import_github_profile_ssh_keys(
        self, request: GithubUserRequest | Mapping[str, Any]
    ) -> Any:
        req = GithubUserRequest.model_validate(request)
        return self._loose_validate(
            await self.post("/user/ssh-keys/github-profile", json=req.model_dump())
        )

    async def safe_import_github_profile_ssh_keys(
        self, request: GithubUserRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.import_github_profile_ssh_keys, request)

    async def create_ssh_key(self, request: CreateSshKeyRequest | Mapping[str, Any]) -> Any:
        req = CreateSshKeyRequest.model_validate(request)
        return self._loose_validate(await self.post("/user/ssh-keys", json=req.model_dump()))

    async def safe_create_ssh_key(
        self, request: CreateSshKeyRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.create_ssh_key, request)

    async def delete_ssh_key(self, request: KeyIdRequest | Mapping[str, Any]) -> None:
        req = KeyIdRequest.model_validate(request)
        await self.request("DELETE", f"/user/ssh-keys/{req.key_id}")
        return None

    async def safe_delete_ssh_key(
        self, request: KeyIdRequest | Mapping[str, Any]
    ) -> SafeResult[None]:
        return await self.safe(self.delete_ssh_key, request)

    async def sync_github_ssh_keys(self) -> Any:
        return self._loose_validate(await self.post("/user/ssh-keys/github-sync", json={}))

    async def safe_sync_github_ssh_keys(self) -> SafeResult[Any]:
        return await self.safe(self.sync_github_ssh_keys)

    async def get_cvm_status_batch(
        self, request: StatusBatchRequest | Mapping[str, Any]
    ) -> dict[str, CvmStatus]:
        req = StatusBatchRequest.model_validate(request)
        raw = await self.post("/status/batch", json={"vm_uuids": req.vm_uuids})
        return {
            k: CvmStatus.model_validate(v if isinstance(v, dict) else v.model_dump())
            for k, v in raw.items()
        }

    async def safe_get_cvm_status_batch(
        self, request: StatusBatchRequest | Mapping[str, Any]
    ) -> SafeResult[dict[str, CvmStatus]]:
        return await self.safe(self.get_cvm_status_batch, request)

    async def get_cvm_user_config(self, request: CvmIdRequest | Mapping[str, Any]) -> Any:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return self._loose_validate(await self.get(f"/cvms/{cvm_id}/user_config"))

    async def safe_get_cvm_user_config(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_cvm_user_config, request)

    async def get_cvm_annotations(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> CvmAnnotationsResponse:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return cast(CvmAnnotationsResponse, await self.get(f"/cvms/{cvm_id}/annotations"))

    async def safe_get_cvm_annotations(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmAnnotationsResponse]:
        return await self.safe(self.get_cvm_annotations, request)

    async def update_cvm_annotations(
        self, request: UpdateCvmAnnotationsRequest | Mapping[str, Any]
    ) -> CvmAnnotationsResponse:
        req = UpdateCvmAnnotationsRequest.model_validate(request)
        return cast(
            CvmAnnotationsResponse,
            await self.request(
                "PUT", f"/cvms/{req.resolved}/annotations", json={"annotations": req.annotations}
            ),
        )

    async def safe_update_cvm_annotations(
        self, request: UpdateCvmAnnotationsRequest | Mapping[str, Any]
    ) -> SafeResult[CvmAnnotationsResponse]:
        return await self.safe(self.update_cvm_annotations, request)

    async def get_cvm_init_scripts(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> CvmInitScriptsResponse:
        cvm_id = CvmIdRequest.model_validate(request).resolved
        return cast(CvmInitScriptsResponse, await self.get(f"/cvms/{cvm_id}/init-scripts"))

    async def safe_get_cvm_init_scripts(
        self, request: CvmIdRequest | Mapping[str, Any]
    ) -> SafeResult[CvmInitScriptsResponse]:
        return await self.safe(self.get_cvm_init_scripts, request)

    async def get_managed_init_scripts(self) -> ManagedInitScriptsResponse:
        return cast(ManagedInitScriptsResponse, await self.get("/managed-init-scripts"))

    async def safe_get_managed_init_scripts(self) -> SafeResult[ManagedInitScriptsResponse]:
        return await self.safe(self.get_managed_init_scripts)

    async def set_app_launch_token(
        self, request: SetAppLaunchTokenRequest | Mapping[str, Any]
    ) -> AppLaunchTokenResponse:
        req = SetAppLaunchTokenRequest.model_validate(request)
        body = req.model_dump(include={"launch_token"}, exclude_none=True)
        return cast(
            AppLaunchTokenResponse, await self.post(f"/apps/{req.app_id}/launch-token", json=body)
        )

    async def safe_set_app_launch_token(
        self, request: SetAppLaunchTokenRequest | Mapping[str, Any]
    ) -> SafeResult[AppLaunchTokenResponse]:
        return await self.safe(self.set_app_launch_token, request)

    async def get_app_launch_token_status(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> AppLaunchTokenStatusResponse:
        req = AppIdRequest.model_validate(request)
        return cast(
            AppLaunchTokenStatusResponse,
            await self.get(f"/apps/{req.app_id}/launch-token"),
        )

    async def safe_get_app_launch_token_status(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> SafeResult[AppLaunchTokenStatusResponse]:
        return await self.safe(self.get_app_launch_token_status, request)

    async def stage_app_launch_token(
        self, request: StageAppLaunchTokenRequest | Mapping[str, Any]
    ) -> StageAppLaunchTokenResponse:
        req = StageAppLaunchTokenRequest.model_validate(request)
        return cast(
            StageAppLaunchTokenResponse,
            await self.post(
                f"/apps/{req.app_id}/launch-token/stage",
                json={"target": req.target, "dry_run": req.dry_run},
            ),
        )

    async def safe_stage_app_launch_token(
        self, request: StageAppLaunchTokenRequest | Mapping[str, Any]
    ) -> SafeResult[StageAppLaunchTokenResponse]:
        return await self.safe(self.stage_app_launch_token, request)

    async def cancel_app_launch_token_change(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> None:
        req = AppIdRequest.model_validate(request)
        await self.request("POST", f"/apps/{req.app_id}/launch-token/cancel", json={})

    async def safe_cancel_app_launch_token_change(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> SafeResult[None]:
        return await self.safe(self.cancel_app_launch_token_change, request)

    async def refresh_cvm_instance_id(
        self, request: RefreshCvmInstanceIdRequest | Mapping[str, Any]
    ) -> Any:
        req = RefreshCvmInstanceIdRequest.model_validate(request)
        body = {"overwrite": req.overwrite, "dry_run": req.dry_run}
        return self._loose_validate(
            await self.request("PATCH", f"/cvms/{req.resolved}/instance-id", json=body)
        )

    async def safe_refresh_cvm_instance_id(
        self, request: RefreshCvmInstanceIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.refresh_cvm_instance_id, request)

    async def refresh_cvm_instance_ids(
        self, request: RefreshCvmInstanceIdsRequest | Mapping[str, Any]
    ) -> Any:
        req = RefreshCvmInstanceIdsRequest.model_validate(request)
        return self._loose_validate(
            await self.request(
                "PATCH", "/cvms/instance-ids", json=req.model_dump(exclude_none=True)
            )
        )

    async def safe_refresh_cvm_instance_ids(
        self, request: RefreshCvmInstanceIdsRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.refresh_cvm_instance_ids, request)

    async def replicate_cvm(self, request: ReplicateCvmRequest | Mapping[str, Any]) -> Any:
        req = ReplicateCvmRequest.model_validate(request)
        return self._loose_validate(
            await self.post(f"/cvms/{req.resolved}/replicas", json=_replica_body(req))
        )

    async def safe_replicate_cvm(
        self, request: ReplicateCvmRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.replicate_cvm, request)

    async def get_app_list(self, request: Mapping[str, Any] | None = None) -> Any:
        return self._loose_validate(await self.get("/apps", params=dict(request or {})))

    async def safe_get_app_list(self, request: Mapping[str, Any] | None = None) -> SafeResult[Any]:
        return await self.safe(self.get_app_list, request)

    async def get_app_info(self, request: AppIdRequest | Mapping[str, Any]) -> Any:
        req = AppIdRequest.model_validate(request)
        return self._loose_validate(await self.get(f"/apps/{req.app_id}"))

    async def safe_get_app_info(self, request: AppIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.get_app_info, request)

    async def get_app_cvms(self, request: AppIdRequest | Mapping[str, Any]) -> Any:
        req = AppIdRequest.model_validate(request)
        return self._loose_validate(await self.get(f"/apps/{req.app_id}/cvms"))

    async def safe_get_app_cvms(self, request: AppIdRequest | Mapping[str, Any]) -> SafeResult[Any]:
        return await self.safe(self.get_app_cvms, request)

    async def create_app_instance(
        self, request: CreateAppInstanceRequest | Mapping[str, Any]
    ) -> Any:
        req = CreateAppInstanceRequest.model_validate(request)
        body = {
            "name": req.name,
            **({"node": req.node} if req.node is not None else {}),
            "docker_compose_file": req.docker_compose_file,
            "pre_launch_script": req.pre_launch_script,
            "encrypted_env": req.encrypted_env,
            "compose_hash": req.compose_hash,
            "token": req.token,
            "transaction_hash": req.transaction_hash,
            "os_image": req.os_image,
            "kms_urls": req.kms_urls,
            "gateway_urls": req.gateway_urls,
        }
        return self._validate(
            ReplicaVM, await self.post(f"/apps/{req.app_id}/instances", json=body)
        )

    async def safe_create_app_instance(
        self, request: CreateAppInstanceRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.create_app_instance, request)

    async def get_app_revisions(self, request: AppRevisionsRequest | Mapping[str, Any]) -> Any:
        req = AppRevisionsRequest.model_validate(request)
        params = {"page": req.page, "page_size": req.page_size}
        params = {k: v for k, v in params.items() if v is not None}
        return self._loose_validate(
            await self.get(f"/apps/{req.app_id}/revisions", params=params or None)
        )

    async def safe_get_app_revisions(
        self, request: AppRevisionsRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_app_revisions, request)

    async def get_app_revision_detail(
        self, request: AppRevisionDetailRequest | Mapping[str, Any]
    ) -> Any:
        req = AppRevisionDetailRequest.model_validate(request)
        params = None
        if req.raw_compose_file is not None:
            params = {"raw_compose_file": req.raw_compose_file}
        return self._loose_validate(
            await self.get(f"/apps/{req.app_id}/revisions/{req.revision_id}", params=params)
        )

    async def safe_get_app_revision_detail(
        self, request: AppRevisionDetailRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_app_revision_detail, request)

    async def get_app_filter_options(self) -> Any:
        return self._loose_validate(await self.get("/apps/filter-options"))

    async def safe_get_app_filter_options(self) -> SafeResult[Any]:
        return await self.safe(self.get_app_filter_options)

    async def get_app_attestation(self, request: AppIdRequest | Mapping[str, Any]) -> Any:
        req = AppIdRequest.model_validate(request)
        return self._loose_validate(await self.get(f"/apps/{req.app_id}/attestations"))

    async def safe_get_app_attestation(
        self, request: AppIdRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_app_attestation, request)

    async def get_kms_on_chain_detail(
        self, request: KmsOnChainDetailRequest | Mapping[str, Any]
    ) -> Any:
        req = KmsOnChainDetailRequest.model_validate(request)
        return self._loose_validate(await self.get(f"/kms/on-chain/{req.chain}"))

    async def safe_get_kms_on_chain_detail(
        self, request: KmsOnChainDetailRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_kms_on_chain_detail, request)

    async def get_os_images(
        self, request: GetOsImagesRequest | Mapping[str, Any] | None = None
    ) -> Any:
        req = GetOsImagesRequest.model_validate(request or {})
        params = req.model_dump(exclude_none=True)
        return self._loose_validate(await self.get("/os-images", params=params or None))

    async def safe_get_os_images(
        self, request: GetOsImagesRequest | Mapping[str, Any] | None = None
    ) -> SafeResult[Any]:
        return await self.safe(self.get_os_images, request)

    async def get_app_device_allowlist(
        self, request: GetAppDeviceAllowlistRequest | Mapping[str, Any]
    ) -> Any:
        req = GetAppDeviceAllowlistRequest.model_validate(request)
        return self._loose_validate(await self.get(f"/apps/{req.app_id}/device-allowlist"))

    async def safe_get_app_device_allowlist(
        self, request: GetAppDeviceAllowlistRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.get_app_device_allowlist, request)

    async def check_cvm_is_allowed(
        self, request: CheckCvmIsAllowedRequest | Mapping[str, Any]
    ) -> Any:
        req = CheckCvmIsAllowedRequest.model_validate(request)
        body = req.model_dump(exclude={"cvm_id"}, exclude_none=True)
        return self._loose_validate(await self.post(f"/cvms/{req.cvm_id}/is-allowed", json=body))

    async def safe_check_cvm_is_allowed(
        self, request: CheckCvmIsAllowedRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.check_cvm_is_allowed, request)

    async def check_app_is_allowed(
        self, request: CheckAppIsAllowedRequest | Mapping[str, Any]
    ) -> Any:
        req = CheckAppIsAllowedRequest.model_validate(request)
        body = req.model_dump(exclude={"app_id"}, exclude_none=True)
        return self._loose_validate(await self.post(f"/apps/{req.app_id}/is-allowed", json=body))

    async def safe_check_app_is_allowed(
        self, request: CheckAppIsAllowedRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.check_app_is_allowed, request)

    async def _logs_api_get(self, path: str) -> Any:
        headers = self.config.merged_headers(_logs_api_headers(path))
        response = await self._client.get(path, headers=headers, follow_redirects=False)
        if not response.is_success:
            raise self._to_api_error(response)
        return response.json()

    async def fetch_cvm_logs(
        self,
        cvm_id: str,
        source: CvmLogSource,
        *,
        tail: int | str | None = None,
        since: str | int | None = None,
        until: str | int | None = None,
        timestamps: bool = False,
        ansi: bool = False,
        format: CvmLogFormat | None = None,
        log_http: httpx.AsyncClient | None = None,
    ) -> str | list[CvmLogEntry]:
        return await _afetch_cvm_logs(
            api_get=self._logs_api_get,
            log_http=log_http,
            cvm_id=cvm_id,
            source=source,
            tail=tail,
            since=since,
            until=until,
            timestamps=timestamps,
            ansi=ansi,
            format=format,
            user_agent=self.config.merged_headers().get("User-Agent"),
        )

    def follow_cvm_logs(
        self,
        cvm_id: str,
        source: CvmLogSource,
        *,
        tail: int | str | None = None,
        since: str | int | None = None,
        until: str | int | None = None,
        timestamps: bool = False,
        ansi: bool = False,
        format: CvmLogFormat | None = None,
        log_http: httpx.AsyncClient | None = None,
    ) -> AsyncGenerator[str | CvmLogEntry, None]:
        """Async iterator over a followed log stream; stop with aclose() or task cancel.

        Node logs, and container logs with ``format="text"``, yield lines. Container logs
        otherwise (the default, or ``format="ndjson"``) yield ``{channel, message}`` entries.
        """
        return _afollow_cvm_logs(
            api_get=self._logs_api_get,
            log_http=log_http,
            cvm_id=cvm_id,
            source=source,
            tail=tail,
            since=since,
            until=until,
            timestamps=timestamps,
            ansi=ansi,
            format=format,
            user_agent=self.config.merged_headers().get("User-Agent"),
        )

    async def check_app_cvms_is_allowed(
        self, request: CheckAppCvmsIsAllowedRequest | Mapping[str, Any]
    ) -> Any:
        req = CheckAppCvmsIsAllowedRequest.model_validate(request)
        return self._loose_validate(await self.post(f"/apps/{req.app_id}/cvms/is-allowed", json={}))

    async def safe_check_app_cvms_is_allowed(
        self, request: CheckAppCvmsIsAllowedRequest | Mapping[str, Any]
    ) -> SafeResult[Any]:
        return await self.safe(self.check_app_cvms_is_allowed, request)


def create_client(**kwargs: Any) -> PhalaCloud:
    return PhalaCloud(**kwargs)


def create_async_client(**kwargs: Any) -> AsyncPhalaCloud:
    return AsyncPhalaCloud(**kwargs)
