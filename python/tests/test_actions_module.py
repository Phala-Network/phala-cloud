import inspect

from phala_cloud import AsyncPhalaCloud, PhalaCloud, actions


def test_sync_and_async_client_action_signatures_match() -> None:
    def signatures(client: type) -> dict[str, inspect.Signature]:
        return {
            name: inspect.signature(method)
            for name, method in inspect.getmembers(client, inspect.isfunction)
            if not name.startswith("_")
        }

    sync = signatures(PhalaCloud)
    async_ = signatures(AsyncPhalaCloud)
    assert sync.keys() - {"close"} == async_.keys() - {"aclose"}
    # These methods expose client- or iterator-specific types.
    for name in sync.keys() - {"close", "with_version", "fetch_cvm_logs", "follow_cvm_logs"}:
        assert sync[name] == async_[name], name


def test_actions_exports_have_core_entries() -> None:
    required = [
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
        "get_kms_on_chain_detail",
        "safe_get_kms_on_chain_detail",
        "get_os_images",
        "safe_get_os_images",
        "get_app_device_allowlist",
        "safe_get_app_device_allowlist",
    ]
    for name in required:
        assert hasattr(actions, name)
