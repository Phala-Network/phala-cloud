package phala

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// cvmPath returns the API path for a CVM, resolving the ID format.
func cvmPath(cvmID string, subpath ...string) string {
	p := "/cvms/" + ResolveCVMID(cvmID)
	for _, s := range subpath {
		p += "/" + s
	}
	return p
}

// ProvisionCVM prepares a new CVM creation (phase 1 of the two-phase create).
// It POSTs the provision payload to /cvms and returns app_id, compose_hash, the
// env-encryption pubkey, and a one-time commit token. The legacy
// POST /cvms/provision endpoint remains available but is deprecated.
func (c *Client) ProvisionCVM(ctx context.Context, req *ProvisionCVMRequest) (*ProvisionCVMResponse, error) {
	var result ProvisionCVMResponse
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", "/cvms", req, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// CommitCVMProvision commits a provision to create a CVM or order a GPU rental.
// For a staged rental, the API error's GPURentalPaymentRequired method exposes checkout.
func (c *Client) CommitCVMProvision(ctx context.Context, req *CommitCVMProvisionRequest) (*CommitCVMProvisionResponse, error) {
	var result CommitCVMProvisionResponse
	if err := c.commitCVMProvision(ctx, req, &result, &result.GPURentalOrder); err != nil {
		return nil, err
	}
	return &result, nil
}

// CommitCVMProvisionV20260121 commits a provisioned CVM using the pre-hashid response schema.
func (c *Client) CommitCVMProvisionV20260121(ctx context.Context, req *CommitCVMProvisionRequest) (*CommitCVMProvisionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CommitCVMProvisionResponseV20260121
	if err := c.commitCVMProvision(ctx, req, &result, &result.GPURentalOrder); err != nil {
		return nil, err
	}
	return &result, nil
}

func (c *Client) commitCVMProvision(ctx context.Context, req *CommitCVMProvisionRequest, result any, rentalOrder **CreatedGPURentalOrder) error {
	var body json.RawMessage
	if err := c.doJSON(ctx, "POST", "/cvms", req, &body); err != nil {
		return err
	}
	if err := json.Unmarshal(body, result); err != nil {
		return err
	}
	var order CreatedGPURentalOrder
	if err := json.Unmarshal(body, &order); err != nil {
		return err
	}
	if order.OrderID != "" {
		*rentalOrder = &order
	}
	return nil
}

var gpuRentalPollPath = regexp.MustCompile(`^/api/v1/gpu-rental/stages/([A-Za-z0-9_-]+)/status$`)
var gpuRentalStagePath = regexp.MustCompile(`(/(?:gpu-rental/stages|(?:pay|token-grant)/gpu-order)/)[A-Za-z0-9_-]+`)

func redactGPURentalStageValue(value any, redact func(string) string) any {
	switch v := value.(type) {
	case string:
		return redact(v)
	case []any:
		for i, item := range v {
			v[i] = redactGPURentalStageValue(item, redact)
		}
	case map[string]any:
		result := make(map[string]any, len(v))
		for key, item := range v {
			result[redact(key)] = redactGPURentalStageValue(item, redact)
		}
		return result
	}
	return value
}

// Only poll errors are sanitized; commit errors carry the caller's checkout handoff.
func redactGPURentalStageAPIError(err *APIError, redact func(string) string) {
	err.Message = redact(err.Message)
	err.RequestID = redact(err.RequestID)
	err.ErrorCode = redact(err.ErrorCode)
	err.Detail = redactGPURentalStageValue(err.Detail, redact)
	for i, detail := range err.Details {
		err.Details[i] = ErrorDetail{
			Field: redact(detail.Field), Message: redact(detail.Message),
			Value: redactGPURentalStageValue(detail.Value, redact),
		}
	}
	for i, suggestion := range err.Suggestions {
		err.Suggestions[i] = redact(suggestion)
	}
	for i, link := range err.Links {
		err.Links[i] = ErrorLink{URL: redact(link.URL), Label: redact(link.Label)}
	}
	headers := make(http.Header, len(err.Headers))
	for key, values := range err.Headers {
		for _, value := range values {
			headers.Add(redact(key), redact(value))
		}
	}
	err.Headers = headers

	// Redact decoded JSON strings too, so escaping a token does not hide it
	// from redaction in the raw body.
	var body any
	decoder := json.NewDecoder(strings.NewReader(err.Body))
	decoder.UseNumber()
	if json.Valid([]byte(err.Body)) && decoder.Decode(&body) == nil {
		if encoded, marshalErr := json.Marshal(redactGPURentalStageValue(body, redact)); marshalErr == nil {
			err.Body = string(encoded)
			return
		}
	}
	err.Body = redact(err.Body)
}

type redactedGPURentalTransportError struct {
	message string
	cause   error
}

func (e redactedGPURentalTransportError) Error() string { return e.message }

// Preserve errors.Is without exposing the raw transport error via errors.Unwrap.
func (e redactedGPURentalTransportError) Is(target error) bool { return errors.Is(e.cause, target) }

// GetGPURentalStageStatus reads the status once at the relative poll URL from a payment challenge.
func (c *Client) GetGPURentalStageStatus(ctx context.Context, pollURL string) (*GPURentalStageStatus, error) {
	match := gpuRentalPollPath.FindStringSubmatch(pollURL)
	if match == nil {
		return nil, fmt.Errorf("phala: invalid GPU rental payment status URL")
	}
	base, err := url.Parse(c.baseURL)
	if err != nil {
		return nil, err
	}
	// The stage token is the only credential. Keep the transport and redirect
	// policy, but isolate this request from the API credentials and cookie jar.
	pollClient := *c
	pollClient.baseURL = (&url.URL{Scheme: base.Scheme, Host: base.Host}).String()
	pollClient.apiKey, pollClient.bearerToken, pollClient.workspace = "", "", ""
	pollClient.headers = make(map[string]string, len(c.headers))
	for key, value := range c.headers {
		switch http.CanonicalHeaderKey(key) {
		case "X-Api-Key", "Authorization", "Cookie", "X-Phala-Workspace":
		default:
			pollClient.headers[key] = value
		}
	}
	httpClient := *c.httpClient
	httpClient.Jar = nil
	pollClient.httpClient = &httpClient
	redact := func(value string) string {
		return gpuRentalStagePath.ReplaceAllString(strings.ReplaceAll(value, match[1], "REDACTED"), "${1}REDACTED")
	}
	var result GPURentalStageStatus
	// Redact each attempt before the retry loop can format its error.
	err = pollClient.doReadWithRetry(ctx, func() error {
		err := pollClient.doJSON(ctx, http.MethodGet, pollURL, nil, &result)
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			sanitized := *urlErr
			sanitized.URL = redact(urlErr.URL)
			message := urlErr.Err.Error()
			if redacted := redact(message); redacted != message {
				sanitized.Err = redactedGPURentalTransportError{message: redacted, cause: urlErr.Err}
			}
			return &sanitized
		}
		var apiErr *APIError
		if errors.As(err, &apiErr) {
			redactGPURentalStageAPIError(apiErr, redact)
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMList returns a paginated list of CVMs.
func (c *Client) GetCVMList(ctx context.Context, opts *GetCVMListOptions) (*PaginatedCVMInfos, error) {
	path := buildCVMListPath(opts)
	var result PaginatedCVMInfos
	if err := c.getJSON(ctx, path, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMListV20260121 returns a paginated list of CVMs using the v20260121 response schema.
func (c *Client) GetCVMListV20260121(ctx context.Context, opts *GetCVMListOptions) (*PaginatedCVMInfosV20260121, error) {
	c = c.withVersion("2026-01-21")
	path := buildCVMListPath(opts)
	var result PaginatedCVMInfosV20260121
	if err := c.getJSON(ctx, path, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

func buildCVMListPath(opts *GetCVMListOptions) string {
	path := "/cvms/paginated"
	if opts == nil {
		return path
	}
	q := url.Values{}
	if opts.Page != nil {
		q.Set("page", fmt.Sprintf("%d", *opts.Page))
	}
	if opts.PageSize != nil {
		q.Set("page_size", fmt.Sprintf("%d", *opts.PageSize))
	}
	if opts.Family != nil {
		q.Set("family", *opts.Family)
	}
	for _, t := range opts.InstanceTypes {
		q.Add("instance_types", t)
	}
	if opts.Search != nil {
		q.Set("search", *opts.Search)
	}
	for _, status := range opts.Status {
		q.Add("status", status)
	}
	if opts.BaseImage != nil {
		q.Set("base_image", *opts.BaseImage)
	}
	if opts.KMSSlug != nil {
		q.Set("kms_slug", *opts.KMSSlug)
	}
	if opts.KMSType != nil {
		q.Set("kms_type", *opts.KMSType)
	}
	if opts.Node != nil {
		q.Set("node", *opts.Node)
	}
	if opts.Region != nil {
		q.Set("region", *opts.Region)
	}
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	return path
}

// GetCVMInfo returns detailed information about a CVM.
func (c *Client) GetCVMInfo(ctx context.Context, cvmID string) (*CVMInfo, error) {
	return c.GetCVMInfoWithOptions(ctx, cvmID, nil)
}

// GetCVMInfoOptions configures optional CVM detail query parameters.
type GetCVMInfoOptions struct {
	IncludeCompose *bool
}

// GetCVMInfoWithOptions returns CVM details using the configured API version.
// IncludeCompose controls compose_file for API version 2026-11-11 and later.
func (c *Client) GetCVMInfoWithOptions(ctx context.Context, cvmID string, opts *GetCVMInfoOptions) (*CVMInfo, error) {
	path := cvmPath(cvmID)
	if opts != nil && opts.IncludeCompose != nil {
		q := url.Values{}
		q.Set("include_compose", strconv.FormatBool(*opts.IncludeCompose))
		path += "?" + q.Encode()
	}
	var result CVMInfo
	if err := c.getJSON(ctx, path, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMGPUStatus returns observed GPU status for a CVM. CPU-only CVMs return 404.
func (c *Client) GetCVMGPUStatus(ctx context.Context, cvmID string) (*CVMGPUStatus, error) {
	var result CVMGPUStatus
	if err := c.getJSON(ctx, cvmPath(cvmID, "gpu-status"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMInfoV20260121 returns CVM information using the v20260121 response schema.
func (c *Client) GetCVMInfoV20260121(ctx context.Context, cvmID string) (*CVMInfoV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CVMInfoV20260121
	if err := c.getJSON(ctx, cvmPath(cvmID), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMState returns the current state of a CVM.
func (c *Client) GetCVMState(ctx context.Context, cvmID string) (*CVMState, error) {
	var result CVMState
	if err := c.getJSON(ctx, cvmPath(cvmID, "state"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMStats returns statistics for a CVM.
func (c *Client) GetCVMStats(ctx context.Context, cvmID string) (*CVMStats, error) {
	var result CVMStats
	if err := c.getJSON(ctx, cvmPath(cvmID, "stats"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMNetwork returns network information for a CVM.
func (c *Client) GetCVMNetwork(ctx context.Context, cvmID string) (*CVMNetwork, error) {
	var result CVMNetwork
	if err := c.getJSON(ctx, cvmPath(cvmID, "network"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMContainersStats returns container statistics for a CVM.
func (c *Client) GetCVMContainersStats(ctx context.Context, cvmID string) (*CVMContainersStats, error) {
	var result CVMContainersStats
	if err := c.getJSON(ctx, cvmPath(cvmID, "composition"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMAttestation returns attestation data for a CVM.
func (c *Client) GetCVMAttestation(ctx context.Context, cvmID string) (*CVMAttestation, error) {
	var result CVMAttestation
	if err := c.getJSON(ctx, cvmPath(cvmID, "attestation"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCVMUserConfig returns user configuration for a CVM.
func (c *Client) GetCVMUserConfig(ctx context.Context, cvmID string) (*CVMUserConfig, error) {
	var result CVMUserConfig
	if err := c.getJSON(ctx, cvmPath(cvmID, "user_config"), &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetAvailableOSImages returns available OS images for a CVM.
func (c *Client) GetAvailableOSImages(ctx context.Context, cvmID string) ([]CvmAvailableOSImage, error) {
	var result []CvmAvailableOSImage
	if err := c.getJSON(ctx, cvmPath(cvmID, "available-os-images"), &result); err != nil {
		return nil, err
	}
	return result, nil
}

// StartCVM starts a CVM.
func (c *Client) StartCVM(ctx context.Context, cvmID string) (*CVMActionResponse, error) {
	var result CVMActionResponse
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "start"), nil, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// StartCVMV20260121 starts a CVM using the pre-hashid response schema.
func (c *Client) StartCVMV20260121(ctx context.Context, cvmID string) (*CVMActionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CVMActionResponseV20260121
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "start"), nil, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// RedeployCVMRevisionRequest is the request body for redeploying a single
// CVM to an app revision.
type RedeployCVMRevisionRequest struct {
	// EncryptedEnv is an optional encrypted environment blob. When empty
	// it is omitted from the request and the CVM keeps the environment
	// it currently has, even if the target revision was deployed with
	// different secrets. A rollback after a failed update therefore keeps
	// the failed update's environment.
	//
	// If the target revision's allowed_envs differ from the current
	// ones, pass a blob encrypted with the app's env encryption public
	// key (the same way as at deploy time).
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
	// waiting update's correlation ID to confirm the replacement.
	ConfirmFinalityReplacement string `json:"-"`
}

// RedeployCVMRevisionResponse is returned when a CVM redeploy is accepted.
type RedeployCVMRevisionResponse struct {
	Message string `json:"message"`
	// CorrelationID identifies the accepted operation. Poll the CVM's
	// in-progress operation (GetCVMInfo or GetCVMState, Operation.CorrelationID)
	// until it finishes and check the outcome, rather than waiting only for
	// compose_hash to change.
	CorrelationID string `json:"correlation_id"`
	Status        string `json:"status"`
}

// RedeployCVMRevision schedules an async redeploy of a single CVM to the
// named app revision. The endpoint returns 202 on accept. A nil req is
// valid and keeps the CVM's current environment.
//
// HTTP 465 from the backend means on-chain KMS compose-hash registration
// is required; surfaced as a regular *APIError.
func (c *Client) RedeployCVMRevision(ctx context.Context, cvmID, revisionID string, req *RedeployCVMRevisionRequest) (*RedeployCVMRevisionResponse, error) {
	var result RedeployCVMRevisionResponse
	path := cvmPath(cvmID, "revisions", url.PathEscape(revisionID), "redeploy")
	// A typed nil pointer would marshal as JSON null; send no body instead.
	var body any
	var headers map[string]string
	if req != nil {
		body = req
		headers = withConfirmFinalityReplacement(nil, req.ConfirmFinalityReplacement)
	}
	if err := c.doJSONWithHeaders(ctx, "POST", path, headers, body, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// StopCVM stops a CVM.
func (c *Client) StopCVM(ctx context.Context, cvmID string) (*CVMActionResponse, error) {
	var result CVMActionResponse
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "stop"), nil, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// StopCVMV20260121 stops a CVM using the pre-hashid response schema.
func (c *Client) StopCVMV20260121(ctx context.Context, cvmID string) (*CVMActionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CVMActionResponseV20260121
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "stop"), nil, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// ShutdownCVM gracefully shuts down a CVM.
func (c *Client) ShutdownCVM(ctx context.Context, cvmID string) (*CVMActionResponse, error) {
	var result CVMActionResponse
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "shutdown"), nil, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// ShutdownCVMV20260121 gracefully shuts down a CVM using the pre-hashid response schema.
func (c *Client) ShutdownCVMV20260121(ctx context.Context, cvmID string) (*CVMActionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CVMActionResponseV20260121
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "shutdown"), nil, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// RestartCVMOptions configures optional parameters for RestartCVM.
type RestartCVMOptions struct {
	Force bool `json:"force"`
}

// RestartCVM restarts a CVM.
func (c *Client) RestartCVM(ctx context.Context, cvmID string, opts *RestartCVMOptions) (*CVMActionResponse, error) {
	body := map[string]bool{"force": false}
	if opts != nil {
		body["force"] = opts.Force
	}
	var result CVMActionResponse
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "restart"), body, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// RestartCVMV20260121 restarts a CVM using the pre-hashid response schema.
func (c *Client) RestartCVMV20260121(ctx context.Context, cvmID string, opts *RestartCVMOptions) (*CVMActionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	body := map[string]bool{"force": false}
	if opts != nil {
		body["force"] = opts.Force
	}
	var result CVMActionResponseV20260121
	err := c.doWithRetry(ctx, func() error {
		return c.doJSON(ctx, "POST", cvmPath(cvmID, "restart"), body, &result)
	})
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// DeleteCVM deletes a CVM.
func (c *Client) DeleteCVM(ctx context.Context, cvmID string) error {
	return c.doWithRetry(ctx, func() error {
		return c.doEmpty(ctx, "DELETE", cvmPath(cvmID))
	})
}

// ReplicateCVM replicates a CVM to another node.
func (c *Client) ReplicateCVM(ctx context.Context, cvmID string, opts *ReplicateCVMOptions) (*CVMActionResponse, error) {
	var result CVMActionResponse
	if err := c.doJSON(ctx, "POST", cvmPath(cvmID, "replicas"), opts, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// ReplicateCVMV20260121 replicates a CVM using the pre-hashid response schema.
func (c *Client) ReplicateCVMV20260121(ctx context.Context, cvmID string, opts *ReplicateCVMOptions) (*CVMActionResponseV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result CVMActionResponseV20260121
	if err := c.doJSON(ctx, "POST", cvmPath(cvmID, "replicas"), opts, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CommitCVMUpdate completes a prepared CVM update with its one-time token.
func (c *Client) CommitCVMUpdate(ctx context.Context, cvmID string, req *CommitCVMUpdateRequest) (*CommitCVMUpdateResponse, error) {
	if req == nil {
		return nil, fmt.Errorf("phala: commit update request is required")
	}
	var result CommitCVMUpdateResponse
	headers := withConfirmFinalityReplacement(nil, req.ConfirmFinalityReplacement)
	if err := c.doJSONWithHeaders(ctx, "POST", cvmPath(cvmID, "commit-update"), headers, req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// PatchCVM applies a multi-field patch to a CVM via PATCH /cvms/{id}.
//
// A 465 response (compose hash registration required, contract-owned KMS) is
// not an error: it returns RequiresOnChainHash with the hash to register.
func (c *Client) PatchCVM(ctx context.Context, cvmID string, req *PatchCVMRequest) (*PatchCVMResponse, error) {
	if req == nil {
		return nil, fmt.Errorf("phala: patch request is required")
	}
	body := *req
	if body.OSImageName != nil {
		if body.Image != nil && *body.Image != *body.OSImageName {
			return nil, fmt.Errorf("phala: Image %q and deprecated OSImageName %q conflict; set Image only", *body.Image, *body.OSImageName)
		}
		body.Image = body.OSImageName
	}

	return c.sendCVMPatch(ctx, cvmID, body)
}

// sendCVMPatch sends the unified PATCH /cvms/{id} and maps a 465 answer to a
// hash-required response.
func (c *Client) sendCVMPatch(ctx context.Context, cvmID string, body PatchCVMRequest) (*PatchCVMResponse, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("phala: marshal request: %w", err)
	}
	var headers map[string]string
	if body.PrepareOnly {
		headers = map[string]string{"X-Prepare-Only": "true"}
	}
	headers = withConfirmFinalityReplacement(headers, body.ConfirmFinalityReplacement)

	var result PatchCVMResponse
	err = c.doWithRetry(ctx, func() error {
		return c.doText(ctx, "PATCH", cvmPath(cvmID), "application/json", string(payload), headers, &result)
	})
	var apiErr *APIError
	if errors.As(err, &apiErr) && apiErr.IsComposePrecondition() {
		return patchCVMHashRequired(apiErr)
	}
	if err != nil {
		return nil, err
	}
	return &result, nil
}

// patchCVMHashRequired maps a 465 error to a hash-required response. A 465
// without compose_hash in its details is not that response, so the original
// *APIError is returned.
func patchCVMHashRequired(apiErr *APIError) (*PatchCVMResponse, error) {
	fields := make(map[string]any, len(apiErr.Details))
	for _, d := range apiErr.Details {
		if d.Field != "" {
			fields[d.Field] = d.Value
		}
	}
	composeHash, _ := fields["compose_hash"].(string)
	if composeHash == "" {
		return nil, apiErr
	}
	resp := &PatchCVMResponse{RequiresOnChainHash: true, ComposeHash: composeHash}
	resp.DeviceID, _ = fields["device_id"].(string)
	resp.CommitToken, _ = fields["commit_token"].(string)
	resp.CommitURL, _ = fields["commit_url"].(string)
	resp.APICommitURL, _ = fields["api_commit_url"].(string)
	switch v := fields["app_id"].(type) {
	case string:
		resp.AppID = v
	case json.Number:
		resp.AppID = v.String()
	case float64:
		resp.AppID = strconv.FormatFloat(v, 'f', -1, 64)
	}
	decodeDetail(fields["kms_info"], &resp.KMSInfo)
	decodeDetail(fields["onchain_status"], &resp.OnchainStatus)
	return resp, nil
}

// decodeDetail re-decodes a JSON value from an error detail into target.
func decodeDetail(value, target any) {
	if value == nil {
		return
	}
	b, err := json.Marshal(value)
	if err != nil {
		return
	}
	_ = json.Unmarshal(b, target)
}

// ConfirmCVMPatch confirms a CVM patch with on-chain transaction hash.
func (c *Client) ConfirmCVMPatch(ctx context.Context, cvmID string, req *ConfirmCVMPatchRequest) (*CVMActionResponse, error) {
	var result CVMActionResponse
	if req == nil {
		return nil, fmt.Errorf("phala: confirm patch request is required")
	}
	headers := withConfirmFinalityReplacement(map[string]string{"X-Compose-Hash": req.ComposeHash, "X-Transaction-Hash": req.TransactionHash}, req.ConfirmFinalityReplacement)
	if err := c.doText(ctx, "PATCH", cvmPath(cvmID), "application/json", "{}", headers, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// ConfirmCVMPatchV20260121 confirms a CVM patch using the pre-hashid response schema.
func (c *Client) ConfirmCVMPatchV20260121(ctx context.Context, cvmID string, req *ConfirmCVMPatchRequest) (*CVMActionResponseV20260121, error) {
	var result CVMActionResponseV20260121
	if req == nil {
		return nil, fmt.Errorf("phala: confirm patch request is required")
	}
	headers := withConfirmFinalityReplacement(map[string]string{"X-Compose-Hash": req.ComposeHash, "X-Transaction-Hash": req.TransactionHash, "X-Phala-Version": "2026-01-21"}, req.ConfirmFinalityReplacement)
	if err := c.doText(ctx, "PATCH", cvmPath(cvmID), "application/json", "{}", headers, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CheckCvmIsAllowed checks if a CVM deployment is allowed by its on-chain contract.
func (c *Client) CheckCvmIsAllowed(ctx context.Context, cvmID string, req *CheckCvmIsAllowedRequest) (*IsAllowedResult, error) {
	var result IsAllowedResult
	if err := c.doJSON(ctx, "POST", cvmPath(cvmID, "is-allowed"), req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// CheckCvmIsAllowedV20260121 checks CVM allowance using the pre-hashid response schema.
func (c *Client) CheckCvmIsAllowedV20260121(ctx context.Context, cvmID string, req *CheckCvmIsAllowedRequest) (*IsAllowedResultV20260121, error) {
	c = c.withVersion("2026-01-21")
	var result IsAllowedResultV20260121
	if err := c.doJSON(ctx, "POST", cvmPath(cvmID, "is-allowed"), req, &result); err != nil {
		return nil, err
	}
	return &result, nil
}
