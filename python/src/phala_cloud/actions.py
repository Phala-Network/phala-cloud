"""Function-style action wrappers (similar to JS SDK exports)."""

from __future__ import annotations

from collections.abc import Awaitable, Mapping
from typing import TYPE_CHECKING, Any, overload

if TYPE_CHECKING:
    from .full_client import (
        AsyncPhalaCloud,
        CommitCvmUpdateRequest,
        CommitCvmUpdateResult,
        CvmIdRequest,
        CvmInfoResult,
        CvmSshCertificateResponse,
        CvmSshKeysResponse,
        GetCvmOperationsRequest,
        IssueCvmSshCertificateRequest,
        PhalaCloud,
        UpdateCvmSshKeysRequest,
    )
    from .models.billing import BillingBalance
    from .models.cvms import CvmGpuStatus, CvmOperation, CvmOperationsPage
    from .result import SafeResult

__all__ = [
    "issue_cvm_ssh_certificate",
    "safe_issue_cvm_ssh_certificate",
    "get_cvm_ssh_keys",
    "safe_get_cvm_ssh_keys",
    "get_cvm_operations",
    "safe_get_cvm_operations",
    "wait_for_cvm_finality",
    "safe_wait_for_cvm_finality",
    "update_cvm_ssh_keys",
    "safe_update_cvm_ssh_keys",
    "commit_cvm_update",
    "safe_commit_cvm_update",
    "revoke_current_api_token",
    "safe_revoke_current_api_token",
    "get_billing_balance",
    "safe_get_billing_balance",
    "get_current_user",
    "safe_get_current_user",
    "get_available_nodes",
    "safe_get_available_nodes",
    "get_cvm_create_resources",
    "safe_get_cvm_create_resources",
    "get_cvm_list",
    "safe_get_cvm_list",
    "get_kms_list",
    "safe_get_kms_list",
    "list_kms_contracts",
    "safe_list_kms_contracts",
    "get_kms_contract",
    "safe_get_kms_contract",
    "list_kms_contract_nodes",
    "safe_list_kms_contract_nodes",
    "list_all_instance_type_families",
    "safe_list_all_instance_type_families",
    "list_family_instance_types",
    "safe_list_family_instance_types",
    "list_workspaces",
    "safe_list_workspaces",
    "get_workspace",
    "safe_get_workspace",
    "get_workspace_nodes",
    "safe_get_workspace_nodes",
    "get_workspace_quotas",
    "safe_get_workspace_quotas",
    "get_cvm_info",
    "safe_get_cvm_info",
    "get_cvm_gpu_status",
    "safe_get_cvm_gpu_status",
    "provision_cvm",
    "safe_provision_cvm",
    "commit_cvm_provision",
    "safe_commit_cvm_provision",
    "get_cvm_compose_file",
    "safe_get_cvm_compose_file",
    "provision_cvm_compose_file_update",
    "safe_provision_cvm_compose_file_update",
    "commit_cvm_compose_file_update",
    "safe_commit_cvm_compose_file_update",
    "update_cvm_envs",
    "safe_update_cvm_envs",
    "update_docker_compose",
    "safe_update_docker_compose",
    "update_pre_launch_script",
    "safe_update_pre_launch_script",
    "get_cvm_pre_launch_script",
    "safe_get_cvm_pre_launch_script",
    "get_pre_launch_script_upgrade_status",
    "safe_get_pre_launch_script_upgrade_status",
    "upgrade_pre_launch_script",
    "safe_upgrade_pre_launch_script",
    "start_cvm",
    "safe_start_cvm",
    "stop_cvm",
    "safe_stop_cvm",
    "shutdown_cvm",
    "safe_shutdown_cvm",
    "restart_cvm",
    "safe_restart_cvm",
    "delete_cvm",
    "safe_delete_cvm",
    "get_cvm_stats",
    "safe_get_cvm_stats",
    "get_cvm_network",
    "safe_get_cvm_network",
    "get_cvm_docker_compose",
    "safe_get_cvm_docker_compose",
    "get_cvm_containers_stats",
    "safe_get_cvm_containers_stats",
    "get_cvm_attestation",
    "safe_get_cvm_attestation",
    "update_cvm_resources",
    "safe_update_cvm_resources",
    "update_cvm_visibility",
    "safe_update_cvm_visibility",
    "get_available_os_images",
    "safe_get_available_os_images",
    "update_os_image",
    "safe_update_os_image",
    "patch_cvm",
    "safe_patch_cvm",
    "confirm_cvm_patch",
    "safe_confirm_cvm_patch",
    "get_cvm_state",
    "safe_get_cvm_state",
    "watch_cvm_state",
    "get_kms_info",
    "safe_get_kms_info",
    "get_app_env_encrypt_pub_key",
    "safe_get_app_env_encrypt_pub_key",
    "next_app_ids",
    "safe_next_app_ids",
    "list_ssh_keys",
    "safe_list_ssh_keys",
    "import_github_profile_ssh_keys",
    "safe_import_github_profile_ssh_keys",
    "create_ssh_key",
    "safe_create_ssh_key",
    "delete_ssh_key",
    "safe_delete_ssh_key",
    "sync_github_ssh_keys",
    "safe_sync_github_ssh_keys",
    "get_cvm_status_batch",
    "safe_get_cvm_status_batch",
    "get_cvm_user_config",
    "safe_get_cvm_user_config",
    "get_cvm_annotations",
    "safe_get_cvm_annotations",
    "update_cvm_annotations",
    "safe_update_cvm_annotations",
    "get_cvm_init_scripts",
    "safe_get_cvm_init_scripts",
    "get_managed_init_scripts",
    "safe_get_managed_init_scripts",
    "set_app_launch_token",
    "safe_set_app_launch_token",
    "get_app_launch_token_status",
    "safe_get_app_launch_token_status",
    "stage_app_launch_token",
    "safe_stage_app_launch_token",
    "cancel_app_launch_token_change",
    "safe_cancel_app_launch_token_change",
    "refresh_cvm_instance_id",
    "safe_refresh_cvm_instance_id",
    "refresh_cvm_instance_ids",
    "safe_refresh_cvm_instance_ids",
    "replicate_cvm",
    "safe_replicate_cvm",
    "get_app_list",
    "safe_get_app_list",
    "get_app_info",
    "safe_get_app_info",
    "get_app_cvms",
    "safe_get_app_cvms",
    "create_app_instance",
    "safe_create_app_instance",
    "get_app_revisions",
    "safe_get_app_revisions",
    "get_app_revision_detail",
    "safe_get_app_revision_detail",
    "get_app_filter_options",
    "safe_get_app_filter_options",
    "get_app_attestation",
    "safe_get_app_attestation",
    "get_kms_on_chain_detail",
    "safe_get_kms_on_chain_detail",
    "get_os_images",
    "safe_get_os_images",
    "get_app_device_allowlist",
    "safe_get_app_device_allowlist",
]


@overload
def issue_cvm_ssh_certificate(
    client: PhalaCloud, request: IssueCvmSshCertificateRequest | Mapping[str, object]
) -> CvmSshCertificateResponse: ...


@overload
def issue_cvm_ssh_certificate(
    client: AsyncPhalaCloud, request: IssueCvmSshCertificateRequest | Mapping[str, object]
) -> Awaitable[CvmSshCertificateResponse]: ...


def issue_cvm_ssh_certificate(
    client: PhalaCloud | AsyncPhalaCloud,
    request: IssueCvmSshCertificateRequest | Mapping[str, object],
) -> CvmSshCertificateResponse | Awaitable[CvmSshCertificateResponse]:
    return client.issue_cvm_ssh_certificate(request)


@overload
def safe_issue_cvm_ssh_certificate(
    client: PhalaCloud, request: IssueCvmSshCertificateRequest | Mapping[str, object]
) -> SafeResult[CvmSshCertificateResponse]: ...


@overload
def safe_issue_cvm_ssh_certificate(
    client: AsyncPhalaCloud, request: IssueCvmSshCertificateRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CvmSshCertificateResponse]]: ...


def safe_issue_cvm_ssh_certificate(
    client: PhalaCloud | AsyncPhalaCloud,
    request: IssueCvmSshCertificateRequest | Mapping[str, object],
) -> SafeResult[CvmSshCertificateResponse] | Awaitable[SafeResult[CvmSshCertificateResponse]]:
    return client.safe_issue_cvm_ssh_certificate(request)


@overload
def get_cvm_ssh_keys(
    client: PhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> CvmSshKeysResponse: ...


@overload
def get_cvm_ssh_keys(
    client: AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> Awaitable[CvmSshKeysResponse]: ...


def get_cvm_ssh_keys(
    client: PhalaCloud | AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> CvmSshKeysResponse | Awaitable[CvmSshKeysResponse]:
    return client.get_cvm_ssh_keys(request)


@overload
def safe_get_cvm_ssh_keys(
    client: PhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> SafeResult[CvmSshKeysResponse]: ...


@overload
def safe_get_cvm_ssh_keys(
    client: AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CvmSshKeysResponse]]: ...


def safe_get_cvm_ssh_keys(
    client: PhalaCloud | AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> SafeResult[CvmSshKeysResponse] | Awaitable[SafeResult[CvmSshKeysResponse]]:
    return client.safe_get_cvm_ssh_keys(request)


@overload
def get_cvm_operations(
    client: PhalaCloud, request: GetCvmOperationsRequest | Mapping[str, object]
) -> CvmOperationsPage: ...


@overload
def get_cvm_operations(
    client: AsyncPhalaCloud, request: GetCvmOperationsRequest | Mapping[str, object]
) -> Awaitable[CvmOperationsPage]: ...


def get_cvm_operations(
    client: PhalaCloud | AsyncPhalaCloud,
    request: GetCvmOperationsRequest | Mapping[str, object],
) -> CvmOperationsPage | Awaitable[CvmOperationsPage]:
    return client.get_cvm_operations(request)


@overload
def safe_get_cvm_operations(
    client: PhalaCloud, request: GetCvmOperationsRequest | Mapping[str, object]
) -> SafeResult[CvmOperationsPage]: ...


@overload
def safe_get_cvm_operations(
    client: AsyncPhalaCloud, request: GetCvmOperationsRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CvmOperationsPage]]: ...


def safe_get_cvm_operations(
    client: PhalaCloud | AsyncPhalaCloud,
    request: GetCvmOperationsRequest | Mapping[str, object],
) -> SafeResult[CvmOperationsPage] | Awaitable[SafeResult[CvmOperationsPage]]:
    return client.safe_get_cvm_operations(request)


@overload
def wait_for_cvm_finality(
    client: PhalaCloud,
    cvm_id: str,
    correlation_id: str,
    *,
    timeout: float = ...,
    poll_interval: float = ...,
) -> CvmOperation: ...


@overload
def wait_for_cvm_finality(
    client: AsyncPhalaCloud,
    cvm_id: str,
    correlation_id: str,
    *,
    timeout: float = ...,
    poll_interval: float = ...,
) -> Awaitable[CvmOperation]: ...


def wait_for_cvm_finality(
    client: PhalaCloud | AsyncPhalaCloud, cvm_id: str, correlation_id: str, **options: float
) -> CvmOperation | Awaitable[CvmOperation]:
    return client.wait_for_cvm_finality(cvm_id, correlation_id, **options)


@overload
def safe_wait_for_cvm_finality(
    client: PhalaCloud,
    cvm_id: str,
    correlation_id: str,
    *,
    timeout: float = ...,
    poll_interval: float = ...,
) -> SafeResult[CvmOperation]: ...


@overload
def safe_wait_for_cvm_finality(
    client: AsyncPhalaCloud,
    cvm_id: str,
    correlation_id: str,
    *,
    timeout: float = ...,
    poll_interval: float = ...,
) -> Awaitable[SafeResult[CvmOperation]]: ...


def safe_wait_for_cvm_finality(
    client: PhalaCloud | AsyncPhalaCloud, cvm_id: str, correlation_id: str, **options: float
) -> SafeResult[CvmOperation] | Awaitable[SafeResult[CvmOperation]]:
    return client.safe_wait_for_cvm_finality(cvm_id, correlation_id, **options)


@overload
def update_cvm_ssh_keys(
    client: PhalaCloud, request: UpdateCvmSshKeysRequest | Mapping[str, object]
) -> CvmSshKeysResponse: ...


@overload
def update_cvm_ssh_keys(
    client: AsyncPhalaCloud, request: UpdateCvmSshKeysRequest | Mapping[str, object]
) -> Awaitable[CvmSshKeysResponse]: ...


def update_cvm_ssh_keys(
    client: PhalaCloud | AsyncPhalaCloud, request: UpdateCvmSshKeysRequest | Mapping[str, object]
) -> CvmSshKeysResponse | Awaitable[CvmSshKeysResponse]:
    return client.update_cvm_ssh_keys(request)


@overload
def safe_update_cvm_ssh_keys(
    client: PhalaCloud, request: UpdateCvmSshKeysRequest | Mapping[str, object]
) -> SafeResult[CvmSshKeysResponse]: ...


@overload
def safe_update_cvm_ssh_keys(
    client: AsyncPhalaCloud, request: UpdateCvmSshKeysRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CvmSshKeysResponse]]: ...


def safe_update_cvm_ssh_keys(
    client: PhalaCloud | AsyncPhalaCloud, request: UpdateCvmSshKeysRequest | Mapping[str, object]
) -> SafeResult[CvmSshKeysResponse] | Awaitable[SafeResult[CvmSshKeysResponse]]:
    return client.safe_update_cvm_ssh_keys(request)


@overload
def commit_cvm_update(
    client: PhalaCloud, request: CommitCvmUpdateRequest | Mapping[str, object]
) -> CommitCvmUpdateResult: ...


@overload
def commit_cvm_update(
    client: AsyncPhalaCloud, request: CommitCvmUpdateRequest | Mapping[str, object]
) -> Awaitable[CommitCvmUpdateResult]: ...


def commit_cvm_update(
    client: PhalaCloud | AsyncPhalaCloud, request: CommitCvmUpdateRequest | Mapping[str, object]
) -> CommitCvmUpdateResult | Awaitable[CommitCvmUpdateResult]:
    return client.commit_cvm_update(request)


@overload
def safe_commit_cvm_update(
    client: PhalaCloud, request: CommitCvmUpdateRequest | Mapping[str, object]
) -> SafeResult[CommitCvmUpdateResult]: ...


@overload
def safe_commit_cvm_update(
    client: AsyncPhalaCloud, request: CommitCvmUpdateRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CommitCvmUpdateResult]]: ...


def safe_commit_cvm_update(
    client: PhalaCloud | AsyncPhalaCloud, request: CommitCvmUpdateRequest | Mapping[str, object]
) -> SafeResult[CommitCvmUpdateResult] | Awaitable[SafeResult[CommitCvmUpdateResult]]:
    return client.safe_commit_cvm_update(request)


@overload
def revoke_current_api_token(client: PhalaCloud) -> None: ...


@overload
def revoke_current_api_token(client: AsyncPhalaCloud) -> Awaitable[None]: ...


def revoke_current_api_token(client: PhalaCloud | AsyncPhalaCloud) -> None | Awaitable[None]:
    return client.revoke_current_api_token()


@overload
def safe_revoke_current_api_token(client: PhalaCloud) -> SafeResult[None]: ...


@overload
def safe_revoke_current_api_token(client: AsyncPhalaCloud) -> Awaitable[SafeResult[None]]: ...


def safe_revoke_current_api_token(
    client: PhalaCloud | AsyncPhalaCloud,
) -> SafeResult[None] | Awaitable[SafeResult[None]]:
    return client.safe_revoke_current_api_token()


@overload
def get_billing_balance(client: PhalaCloud, *, version: str | None = None) -> BillingBalance: ...


@overload
def get_billing_balance(
    client: AsyncPhalaCloud, *, version: str | None = None
) -> Awaitable[BillingBalance]: ...


def get_billing_balance(
    client: PhalaCloud | AsyncPhalaCloud, *, version: str | None = None
) -> BillingBalance | Awaitable[BillingBalance]:
    return client.get_billing_balance(version=version)


@overload
def safe_get_billing_balance(
    client: PhalaCloud, *, version: str | None = None
) -> SafeResult[BillingBalance]: ...


@overload
def safe_get_billing_balance(
    client: AsyncPhalaCloud, *, version: str | None = None
) -> Awaitable[SafeResult[BillingBalance]]: ...


def safe_get_billing_balance(
    client: PhalaCloud | AsyncPhalaCloud, *, version: str | None = None
) -> SafeResult[BillingBalance] | Awaitable[SafeResult[BillingBalance]]:
    return client.safe_get_billing_balance(version=version)


def get_current_user(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_current_user(*args, **kwargs)


def safe_get_current_user(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_current_user(*args, **kwargs)


def get_available_nodes(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_available_nodes(*args, **kwargs)


def safe_get_available_nodes(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_available_nodes(*args, **kwargs)


def get_cvm_create_resources(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_create_resources(*args, **kwargs)


def safe_get_cvm_create_resources(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_create_resources(*args, **kwargs)


def get_cvm_list(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_list(*args, **kwargs)


def safe_get_cvm_list(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_list(*args, **kwargs)


def get_kms_list(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_kms_list(*args, **kwargs)


def safe_get_kms_list(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_kms_list(*args, **kwargs)


def list_kms_contracts(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.list_kms_contracts(*args, **kwargs)


def safe_list_kms_contracts(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_list_kms_contracts(*args, **kwargs)


def get_kms_contract(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_kms_contract(*args, **kwargs)


def safe_get_kms_contract(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_kms_contract(*args, **kwargs)


def list_kms_contract_nodes(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.list_kms_contract_nodes(*args, **kwargs)


def safe_list_kms_contract_nodes(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_list_kms_contract_nodes(*args, **kwargs)


def list_all_instance_type_families(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.list_all_instance_type_families(*args, **kwargs)


def safe_list_all_instance_type_families(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_list_all_instance_type_families(*args, **kwargs)


def list_family_instance_types(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.list_family_instance_types(*args, **kwargs)


def safe_list_family_instance_types(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_list_family_instance_types(*args, **kwargs)


def list_workspaces(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.list_workspaces(*args, **kwargs)


def safe_list_workspaces(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_list_workspaces(*args, **kwargs)


def get_workspace(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_workspace(*args, **kwargs)


def safe_get_workspace(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_workspace(*args, **kwargs)


def get_workspace_nodes(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_workspace_nodes(*args, **kwargs)


def safe_get_workspace_nodes(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_workspace_nodes(*args, **kwargs)


def get_workspace_quotas(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_workspace_quotas(*args, **kwargs)


def safe_get_workspace_quotas(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_workspace_quotas(*args, **kwargs)


@overload
def get_cvm_info(
    client: PhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> CvmInfoResult: ...


@overload
def get_cvm_info(
    client: AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> Awaitable[CvmInfoResult]: ...


def get_cvm_info(
    client: PhalaCloud | AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> CvmInfoResult | Awaitable[CvmInfoResult]:
    return client.get_cvm_info(request)


@overload
def safe_get_cvm_info(
    client: PhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> SafeResult[CvmInfoResult]: ...


@overload
def safe_get_cvm_info(
    client: AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CvmInfoResult]]: ...


def safe_get_cvm_info(
    client: PhalaCloud | AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> SafeResult[CvmInfoResult] | Awaitable[SafeResult[CvmInfoResult]]:
    return client.safe_get_cvm_info(request)


@overload
def get_cvm_gpu_status(
    client: PhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> CvmGpuStatus: ...


@overload
def get_cvm_gpu_status(
    client: AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> Awaitable[CvmGpuStatus]: ...


def get_cvm_gpu_status(
    client: PhalaCloud | AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> CvmGpuStatus | Awaitable[CvmGpuStatus]:
    return client.get_cvm_gpu_status(request)


@overload
def safe_get_cvm_gpu_status(
    client: PhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> SafeResult[CvmGpuStatus]: ...


@overload
def safe_get_cvm_gpu_status(
    client: AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> Awaitable[SafeResult[CvmGpuStatus]]: ...


def safe_get_cvm_gpu_status(
    client: PhalaCloud | AsyncPhalaCloud, request: CvmIdRequest | Mapping[str, object]
) -> SafeResult[CvmGpuStatus] | Awaitable[SafeResult[CvmGpuStatus]]:
    return client.safe_get_cvm_gpu_status(request)


def provision_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.provision_cvm(*args, **kwargs)


def safe_provision_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_provision_cvm(*args, **kwargs)


def commit_cvm_provision(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.commit_cvm_provision(*args, **kwargs)


def safe_commit_cvm_provision(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_commit_cvm_provision(*args, **kwargs)


def get_cvm_compose_file(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_compose_file(*args, **kwargs)


def safe_get_cvm_compose_file(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_compose_file(*args, **kwargs)


def provision_cvm_compose_file_update(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.provision_cvm_compose_file_update(*args, **kwargs)


def safe_provision_cvm_compose_file_update(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_provision_cvm_compose_file_update(*args, **kwargs)


def commit_cvm_compose_file_update(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.commit_cvm_compose_file_update(*args, **kwargs)


def safe_commit_cvm_compose_file_update(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_commit_cvm_compose_file_update(*args, **kwargs)


def update_cvm_envs(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_cvm_envs(*args, **kwargs)


def safe_update_cvm_envs(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_cvm_envs(*args, **kwargs)


def update_docker_compose(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_docker_compose(*args, **kwargs)


def safe_update_docker_compose(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_docker_compose(*args, **kwargs)


def update_pre_launch_script(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_pre_launch_script(*args, **kwargs)


def safe_update_pre_launch_script(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_pre_launch_script(*args, **kwargs)


def get_cvm_pre_launch_script(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_pre_launch_script(*args, **kwargs)


def safe_get_cvm_pre_launch_script(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_pre_launch_script(*args, **kwargs)


def get_pre_launch_script_upgrade_status(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_pre_launch_script_upgrade_status(*args, **kwargs)


def safe_get_pre_launch_script_upgrade_status(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_pre_launch_script_upgrade_status(*args, **kwargs)


def upgrade_pre_launch_script(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.upgrade_pre_launch_script(*args, **kwargs)


def safe_upgrade_pre_launch_script(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_upgrade_pre_launch_script(*args, **kwargs)


def start_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.start_cvm(*args, **kwargs)


def safe_start_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_start_cvm(*args, **kwargs)


def stop_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.stop_cvm(*args, **kwargs)


def safe_stop_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_stop_cvm(*args, **kwargs)


def shutdown_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.shutdown_cvm(*args, **kwargs)


def safe_shutdown_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_shutdown_cvm(*args, **kwargs)


def restart_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.restart_cvm(*args, **kwargs)


def safe_restart_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_restart_cvm(*args, **kwargs)


def delete_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.delete_cvm(*args, **kwargs)


def safe_delete_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_delete_cvm(*args, **kwargs)


def get_cvm_stats(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_stats(*args, **kwargs)


def safe_get_cvm_stats(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_stats(*args, **kwargs)


def get_cvm_network(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_network(*args, **kwargs)


def safe_get_cvm_network(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_network(*args, **kwargs)


def get_cvm_docker_compose(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_docker_compose(*args, **kwargs)


def safe_get_cvm_docker_compose(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_docker_compose(*args, **kwargs)


def get_cvm_containers_stats(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_containers_stats(*args, **kwargs)


def safe_get_cvm_containers_stats(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_containers_stats(*args, **kwargs)


def get_cvm_attestation(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_attestation(*args, **kwargs)


def safe_get_cvm_attestation(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_attestation(*args, **kwargs)


def update_cvm_resources(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_cvm_resources(*args, **kwargs)


def safe_update_cvm_resources(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_cvm_resources(*args, **kwargs)


def update_cvm_visibility(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_cvm_visibility(*args, **kwargs)


def safe_update_cvm_visibility(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_cvm_visibility(*args, **kwargs)


def get_available_os_images(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_available_os_images(*args, **kwargs)


def safe_get_available_os_images(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_available_os_images(*args, **kwargs)


def update_os_image(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_os_image(*args, **kwargs)


def safe_update_os_image(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_os_image(*args, **kwargs)


def patch_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.patch_cvm(*args, **kwargs)


def safe_patch_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_patch_cvm(*args, **kwargs)


def confirm_cvm_patch(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.confirm_cvm_patch(*args, **kwargs)


def safe_confirm_cvm_patch(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_confirm_cvm_patch(*args, **kwargs)


def get_cvm_state(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_state(*args, **kwargs)


def safe_get_cvm_state(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_state(*args, **kwargs)


def watch_cvm_state(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.watch_cvm_state(*args, **kwargs)


def get_kms_info(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_kms_info(*args, **kwargs)


def safe_get_kms_info(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_kms_info(*args, **kwargs)


def get_app_env_encrypt_pub_key(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_env_encrypt_pub_key(*args, **kwargs)


def safe_get_app_env_encrypt_pub_key(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_env_encrypt_pub_key(*args, **kwargs)


def next_app_ids(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.next_app_ids(*args, **kwargs)


def safe_next_app_ids(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_next_app_ids(*args, **kwargs)


def list_ssh_keys(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.list_ssh_keys(*args, **kwargs)


def safe_list_ssh_keys(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_list_ssh_keys(*args, **kwargs)


def import_github_profile_ssh_keys(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.import_github_profile_ssh_keys(*args, **kwargs)


def safe_import_github_profile_ssh_keys(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_import_github_profile_ssh_keys(*args, **kwargs)


def create_ssh_key(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.create_ssh_key(*args, **kwargs)


def safe_create_ssh_key(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_create_ssh_key(*args, **kwargs)


def delete_ssh_key(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.delete_ssh_key(*args, **kwargs)


def safe_delete_ssh_key(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_delete_ssh_key(*args, **kwargs)


def sync_github_ssh_keys(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.sync_github_ssh_keys(*args, **kwargs)


def safe_sync_github_ssh_keys(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_sync_github_ssh_keys(*args, **kwargs)


def get_cvm_status_batch(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_status_batch(*args, **kwargs)


def safe_get_cvm_status_batch(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_status_batch(*args, **kwargs)


def get_cvm_user_config(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_user_config(*args, **kwargs)


def safe_get_cvm_user_config(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_user_config(*args, **kwargs)


def get_cvm_annotations(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_annotations(*args, **kwargs)


def safe_get_cvm_annotations(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_annotations(*args, **kwargs)


def update_cvm_annotations(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.update_cvm_annotations(*args, **kwargs)


def safe_update_cvm_annotations(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_update_cvm_annotations(*args, **kwargs)


def get_cvm_init_scripts(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_cvm_init_scripts(*args, **kwargs)


def safe_get_cvm_init_scripts(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_cvm_init_scripts(*args, **kwargs)


def get_managed_init_scripts(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_managed_init_scripts(*args, **kwargs)


def safe_get_managed_init_scripts(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_managed_init_scripts(*args, **kwargs)


def set_app_launch_token(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.set_app_launch_token(*args, **kwargs)


def safe_set_app_launch_token(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_set_app_launch_token(*args, **kwargs)


def get_app_launch_token_status(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_launch_token_status(*args, **kwargs)


def safe_get_app_launch_token_status(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_launch_token_status(*args, **kwargs)


def stage_app_launch_token(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.stage_app_launch_token(*args, **kwargs)


def safe_stage_app_launch_token(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_stage_app_launch_token(*args, **kwargs)


def cancel_app_launch_token_change(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.cancel_app_launch_token_change(*args, **kwargs)


def safe_cancel_app_launch_token_change(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_cancel_app_launch_token_change(*args, **kwargs)


def refresh_cvm_instance_id(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.refresh_cvm_instance_id(*args, **kwargs)


def safe_refresh_cvm_instance_id(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_refresh_cvm_instance_id(*args, **kwargs)


def refresh_cvm_instance_ids(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.refresh_cvm_instance_ids(*args, **kwargs)


def safe_refresh_cvm_instance_ids(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_refresh_cvm_instance_ids(*args, **kwargs)


def replicate_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.replicate_cvm(*args, **kwargs)


def safe_replicate_cvm(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_replicate_cvm(*args, **kwargs)


def get_app_list(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_list(*args, **kwargs)


def safe_get_app_list(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_list(*args, **kwargs)


def get_app_info(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_info(*args, **kwargs)


def safe_get_app_info(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_info(*args, **kwargs)


def get_app_cvms(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_cvms(*args, **kwargs)


def safe_get_app_cvms(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_cvms(*args, **kwargs)


def create_app_instance(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.create_app_instance(*args, **kwargs)


def safe_create_app_instance(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_create_app_instance(*args, **kwargs)


def get_app_revisions(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_revisions(*args, **kwargs)


def safe_get_app_revisions(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_revisions(*args, **kwargs)


def get_app_revision_detail(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_revision_detail(*args, **kwargs)


def safe_get_app_revision_detail(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_revision_detail(*args, **kwargs)


def get_app_filter_options(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_filter_options(*args, **kwargs)


def safe_get_app_filter_options(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_filter_options(*args, **kwargs)


def get_app_attestation(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_attestation(*args, **kwargs)


def safe_get_app_attestation(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_attestation(*args, **kwargs)


def get_kms_on_chain_detail(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_kms_on_chain_detail(*args, **kwargs)


def safe_get_kms_on_chain_detail(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_kms_on_chain_detail(*args, **kwargs)


def get_os_images(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_os_images(*args, **kwargs)


def safe_get_os_images(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_os_images(*args, **kwargs)


def get_app_device_allowlist(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.get_app_device_allowlist(*args, **kwargs)


def safe_get_app_device_allowlist(client: Any, *args: Any, **kwargs: Any) -> Any:
    return client.safe_get_app_device_allowlist(*args, **kwargs)
