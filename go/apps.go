package phala

import (
	"context"
	"fmt"
	"net/url"
)

// GetAppList returns the list of applications.
func (c *Client) GetAppList(ctx context.Context) (*GetAppListResponse, error) {
	var result GetAppListResponse
	if err := c.getJSON(ctx, "/apps", &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppListV20260121 returns the app list using the v20260121 response schema.
func (c *Client) GetAppListV20260121(ctx context.Context) (*GetAppListResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result GetAppListResponseV20260121
	if err := c.getJSON(ctx, "/apps", &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppInfo returns information about a specific application.
func (c *Client) GetAppInfo(ctx context.Context, appID string) (*AppInfo, error) {
	var result AppInfo
	if err := c.getJSON(ctx, "/apps/"+appID, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppInfoV20260121 returns app information using the v20260121 response schema.
func (c *Client) GetAppInfoV20260121(ctx context.Context, appID string) (*AppInfoV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result AppInfoV20260121
	if err := c.getJSON(ctx, "/apps/"+appID, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppCVMs returns CVMs associated with an application.
func (c *Client) GetAppCVMs(ctx context.Context, appID string) ([]CVMInfoV20260522, error) {
	var result []CVMInfoV20260522
	if err := c.getJSON(ctx, "/apps/"+appID+"/cvms", &result); err != nil {
		return nil, err
	}
	return result, nil
}

// GetAppCVMsV20260121 returns app CVMs using the v20260121 response schema.
func (c *Client) GetAppCVMsV20260121(ctx context.Context, appID string) ([]CVMInfoV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result []CVMInfoV20260121
	if err := c.getJSON(ctx, "/apps/"+appID+"/cvms", &result); err != nil {
		return nil, err
	}
	return result, nil
}

// CreateAppInstance creates a new CVM instance under an existing app.
// The response is a replica VM (top-level vcpu/memory/disk_size and teepod_id),
// not CVMInfo.
func (c *Client) CreateAppInstance(ctx context.Context, appID string, req *CreateAppInstanceRequest) (*ReplicaVM, error) {
	var result ReplicaVM
	if err := c.doJSON(ctx, "POST", "/apps/"+appID+"/instances", req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CreateAppInstanceV20260121 creates an app instance using the v20260121 response schema.
func (c *Client) CreateAppInstanceV20260121(ctx context.Context, appID string, req *CreateAppInstanceRequest) (*ReplicaVMV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result ReplicaVMV20260121
	if err := c.doJSON(ctx, "POST", "/apps/"+appID+"/instances", req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// ReplicateAppCVM creates a replica of a CVM within an application context.
// This uses the app-scoped endpoint POST /apps/{appID}/cvms/{vmUUID}/replicas
// to ensure the new replica is associated with the correct app.
func (c *Client) ReplicateAppCVM(ctx context.Context, appID, vmUUID string, opts *ReplicateCVMOptions) (*CVMActionResponse, error) {
	var result CVMActionResponse
	path := "/apps/" + appID + "/cvms/" + vmUUID + "/replicas"
	if err := c.doJSON(ctx, "POST", path, opts, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// ReplicateAppCVMV20260121 creates an app CVM replica using the pre-hashid response schema.
func (c *Client) ReplicateAppCVMV20260121(ctx context.Context, appID, vmUUID string, opts *ReplicateCVMOptions) (*CVMActionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CVMActionResponseV20260121
	path := "/apps/" + appID + "/cvms/" + vmUUID + "/replicas"
	if err := c.doJSON(ctx, "POST", path, opts, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppRevisions returns revisions for an application.
func (c *Client) GetAppRevisions(ctx context.Context, appID string, opts *PaginationOptions) (*AppRevisionsResponse, error) {
	path := "/apps/" + appID + "/revisions"
	if opts != nil {
		q := url.Values{}
		if opts.Page != nil {
			q.Set("page", fmt.Sprintf("%d", *opts.Page))
		}
		if opts.PageSize != nil {
			q.Set("page_size", fmt.Sprintf("%d", *opts.PageSize))
		}
		if encoded := q.Encode(); encoded != "" {
			path += "?" + encoded
		}
	}
	var result AppRevisionsResponse
	if err := c.getJSON(ctx, path, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppRevisionDetail returns detailed information about a specific revision.
func (c *Client) GetAppRevisionDetail(ctx context.Context, appID, revisionID string) (*AppRevisionDetail, error) {
	var result AppRevisionDetail
	path := fmt.Sprintf("/apps/%s/revisions/%s", appID, revisionID)
	if err := c.getJSON(ctx, path, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// RedeployAppRevisionRequest is the request body for redeploying an app
// revision across a set of CVMs.
type RedeployAppRevisionRequest struct {
	// VMUUIDs lists the CVMs that should adopt the new revision. The
	// backend locks each CVM row, flips compose_hash in place, and
	// enqueues the per-CVM update task; vm_uuid and name are preserved.
	VMUUIDs []string `json:"vm_uuids"`

	// EncryptedEnv is an optional encrypted environment blob. When empty
	// it is omitted from the request and every target CVM keeps the
	// environment it currently has. That is also true when the target
	// revision was deployed with different secrets: a rollback restores the
	// compose file, not the secrets stored with the CVM.
	//
	// If the target revision's allowed_envs differ from the current
	// ones, pass a blob encrypted with the app's env encryption public
	// key (the same way as at deploy time). The same blob is applied to
	// every CVM in VMUUIDs.
	EncryptedEnv string `json:"encrypted_env,omitempty"`

	// AllowEnvMismatch bypasses the server's env-key check. By default the
	// backend rejects the redeploy (HTTP 400, error code ERR-03-017) when
	// the target revision's allowed_envs differ from the keys of the
	// environment currently stored on the CVM, in either direction. Set it
	// only to deliberately keep the current environment despite the
	// mismatch; otherwise pass a re-encrypted EncryptedEnv.
	AllowEnvMismatch bool `json:"allow_env_mismatch,omitempty"`

	// ConfirmFinalityReplacement sets X-Confirm-Finality-Replacement. Empty sends
	// no header: a new update silently replaces a waiting one. Use
	// ConfirmFinalityReplacementNone to get a 412 (see
	// APIError.FinalityReplacementRequired) instead of replacing it, or the
	// waiting update's correlation ID to confirm the replacement. The header
	// applies to every CVM in VMUUIDs.
	ConfirmFinalityReplacement string `json:"-"`
}

// RedeployAppRevision schedules an async redeploy of the named revision
// against the given set of CVMs. The endpoint returns 202 on accept; the
// per-CVM correlation IDs in the response body are not exposed by this
// method. To follow progress, poll each CVM's in-progress operation
// (GetCVMInfo or GetCVMState, Operation.CorrelationID) until it finishes,
// then check the outcome. Waiting only for compose_hash to change can
// miss a failed update. RedeployCVMRevision returns the correlation ID
// directly.
//
// Environment variables follow RedeployAppRevisionRequest.EncryptedEnv:
// when it is empty, each CVM keeps its current environment.
//
// HTTP 465 from the backend means on-chain KMS compose-hash registration
// is required; surfaced as a regular *APIError so callers can decide how
// to present it.
func (c *Client) RedeployAppRevision(ctx context.Context, appID, revisionID string, req *RedeployAppRevisionRequest) error {
	path := fmt.Sprintf("/apps/%s/revisions/%s/redeploy", appID, url.PathEscape(revisionID))
	var headers map[string]string
	if req != nil {
		headers = withConfirmFinalityReplacement(nil, req.ConfirmFinalityReplacement)
	}
	return c.doJSONWithHeaders(ctx, "POST", path, headers, req, nil)
}

// GetAppAttestation returns attestation data for an application.
func (c *Client) GetAppAttestation(ctx context.Context, appID string) (*AppAttestationResponse, error) {
	var result AppAttestationResponse
	if err := c.getJSON(ctx, "/apps/"+appID+"/attestations", &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppDeviceAllowlist returns the device allowlist for an application.
func (c *Client) GetAppDeviceAllowlist(ctx context.Context, appID string) (*DeviceAllowlistResponse, error) {
	var result DeviceAllowlistResponse
	if err := c.getJSON(ctx, "/apps/"+appID+"/device-allowlist", &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppDeviceAllowlistV20260121 returns the device allowlist using the pre-hashid schema.
func (c *Client) GetAppDeviceAllowlistV20260121(ctx context.Context, appID string) (*DeviceAllowlistResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result DeviceAllowlistResponseV20260121
	if err := c.getJSON(ctx, "/apps/"+appID+"/device-allowlist", &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAppFilterOptions returns filter options for application listings.
func (c *Client) GetAppFilterOptions(ctx context.Context) (*AppFilterOptions, error) {
	var result AppFilterOptions
	if err := c.getJSON(ctx, "/apps/filter-options", &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CheckAppIsAllowed checks if a deployment is allowed by an on-chain app contract.
func (c *Client) CheckAppIsAllowed(ctx context.Context, appID string, req *CheckAppIsAllowedRequest) (*IsAllowedResult, error) {
	var result IsAllowedResult
	if err := c.doJSON(ctx, "POST", fmt.Sprintf("/apps/%s/is-allowed", appID), req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CheckAppIsAllowedV20260121 checks app allowance using the pre-hashid response schema.
func (c *Client) CheckAppIsAllowedV20260121(ctx context.Context, appID string, req *CheckAppIsAllowedRequest) (*IsAllowedResultV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result IsAllowedResultV20260121
	if err := c.doJSON(ctx, "POST", fmt.Sprintf("/apps/%s/is-allowed", appID), req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CheckAppCvmsIsAllowed batch checks on-chain allowance for all CVMs under an app.
func (c *Client) CheckAppCvmsIsAllowed(ctx context.Context, appID string) (*AppCvmsBatchIsAllowedResponse, error) {
	var result AppCvmsBatchIsAllowedResponse
	if err := c.doJSON(ctx, "POST", fmt.Sprintf("/apps/%s/cvms/is-allowed", appID), struct{}{}, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CheckAppCvmsIsAllowedV20260121 batch checks allowance using the pre-hashid response schema.
func (c *Client) CheckAppCvmsIsAllowedV20260121(ctx context.Context, appID string) (*AppCvmsBatchIsAllowedResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result AppCvmsBatchIsAllowedResponseV20260121
	if err := c.doJSON(ctx, "POST", fmt.Sprintf("/apps/%s/cvms/is-allowed", appID), struct{}{}, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// SetAppLaunchTokenRequest issues an app launch token.
type SetAppLaunchTokenRequest struct {
	// LaunchToken is the token to issue (at least 32 bytes). Leave it nil to
	// have Phala Cloud generate one.
	LaunchToken *string `json:"launch_token,omitempty"`
}

// AppLaunchTokenResponse is the issued launch token, returned only once.
type AppLaunchTokenResponse struct {
	LaunchToken string `json:"launch_token"`
	// LaunchTokenHash is the value for requirements.launch_token_hash in the
	// compose of every CVM of the app.
	LaunchTokenHash string `json:"launch_token_hash"`
}

// SetAppLaunchToken issues a launch token. A nil req lets Phala Cloud
// generate one. It becomes the app's newest token; the app keeps every token
// it has issued. CVMs keep booting with their current compose: stage the hash
// on them with StageAppLaunchToken and apply each CVM's draft. Phala Cloud and
// the node operator can read the token, so it protects only against parties
// who know the public compose.
func (c *Client) SetAppLaunchToken(ctx context.Context, appID string, req *SetAppLaunchTokenRequest) (*AppLaunchTokenResponse, error) {
	if req == nil {
		req = &SetAppLaunchTokenRequest{}
	}
	var result AppLaunchTokenResponse
	if err := c.doJSON(ctx, "POST", "/apps/"+appID+"/launch-token", req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// AppLaunchTokenCVMStatus is one CVM's launch token status.
type AppLaunchTokenCVMStatus struct {
	VMUUID string  `json:"vm_uuid"`
	Name   *string `json:"name"`
	// RequiresToken is whether the stored compose carries a launch token
	// hash; nil when the compose could not be read.
	RequiresToken *bool `json:"requires_token"`
	// AtTarget is whether the CVM is already where the change is going.
	AtTarget        bool `json:"at_target"`
	HasStagedChange bool `json:"has_staged_change"`
	// LaunchTokenHash is the hash the stored compose carries; nil when it
	// carries none.
	LaunchTokenHash *string `json:"launch_token_hash"`
	// StagedLaunchTokenHash is the hash the draft leaves the CVM with; nil
	// when the draft removes the hash.
	StagedLaunchTokenHash *string `json:"staged_launch_token_hash"`
}

// AppLaunchTokenStatus is an app's launch token status. It never carries a
// token.
type AppLaunchTokenStatus struct {
	// State is "off" (no CVM carries a hash), "on" (every CVM carries the same
	// one) or "changing".
	State string `json:"state"`
	// ChangeTarget is "token" (moving to TargetHash) or "none" (moving to no
	// hash); nil when no change is under way.
	ChangeTarget *string `json:"change_target"`
	// TargetHash is the hash of the token the change moves to.
	TargetHash *string                   `json:"target_hash"`
	CVMTotal   int                       `json:"cvm_total"`
	CVMApplied int                       `json:"cvm_applied"`
	CVMs       []AppLaunchTokenCVMStatus `json:"cvms"`
}

// GetAppLaunchTokenStatus reads whether the app's launch token is off, on or
// being changed, and what each CVM carries and has staged.
func (c *Client) GetAppLaunchTokenStatus(ctx context.Context, appID string) (*AppLaunchTokenStatus, error) {
	var result AppLaunchTokenStatus
	if err := c.doJSON(ctx, "GET", "/apps/"+appID+"/launch-token", nil, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// Launch token stage targets.
const (
	// LaunchTokenTargetNewest stages the newest token's hash.
	LaunchTokenTargetNewest = "newest"
	// LaunchTokenTargetNone stages the removal of the hash.
	LaunchTokenTargetNone = "none"
)

// StageAppLaunchTokenRequest stages the launch token hash on every CVM.
type StageAppLaunchTokenRequest struct {
	// Target is LaunchTokenTargetNewest or LaunchTokenTargetNone.
	Target string `json:"target"`
	// DryRun previews every CVM without storing any draft.
	DryRun bool `json:"dry_run"`
}

// StagedAppLaunchTokenCVM is the result of staging on one CVM.
type StagedAppLaunchTokenCVM struct {
	VMUUID string  `json:"vm_uuid"`
	Name   *string `json:"name"`
	// Status is "staged", "preview" (dry run), "skipped" (already at the
	// target) or "error".
	Status                   string  `json:"status"`
	CurrentComposeHash       *string `json:"current_compose_hash"`
	PreviewComposeHash       *string `json:"preview_compose_hash"`
	NeedsOnchainRegistration *bool   `json:"needs_onchain_registration"`
	// Diff is a unified diff of the CVM's effective compose for this change;
	// nil when skipped or on error.
	Diff         *string `json:"diff,omitempty"`
	ErrorCode    *string `json:"error_code,omitempty"`
	ErrorMessage *string `json:"error_message,omitempty"`
}

// StageAppLaunchTokenResponse is the result of staging the launch token hash.
type StageAppLaunchTokenResponse struct {
	// TargetHash is the hash staged; nil when removing the hash.
	TargetHash *string                   `json:"target_hash"`
	DryRun     bool                      `json:"dry_run"`
	CVMs       []StagedAppLaunchTokenCVM `json:"cvms"`
}

// StageAppLaunchToken adds a draft entry to every CVM of the app that changes
// only requirements.launch_token_hash. Nothing is applied and no CVM restarts:
// apply each CVM's draft afterwards. A CVM that fails is reported in its own
// result and does not stop the others.
func (c *Client) StageAppLaunchToken(ctx context.Context, appID string, req StageAppLaunchTokenRequest) (*StageAppLaunchTokenResponse, error) {
	var result StageAppLaunchTokenResponse
	if err := c.doJSON(ctx, "POST", "/apps/"+appID+"/launch-token/stage", req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CancelAppLaunchTokenChange removes the staged launch token entries from
// every CVM's draft. Other staged entries and every token stay, and repeating
// the call changes nothing.
func (c *Client) CancelAppLaunchTokenChange(ctx context.Context, appID string) error {
	return c.doEmpty(ctx, "POST", "/apps/"+appID+"/launch-token/cancel")
}
