package phala

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"testing"
)

func TestSharedCVMUpdates(t *testing.T) {
	raw, err := os.ReadFile("../test-vectors/cvm_updates.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		ID, Version                   string
		Resources, Visibility, GPU    json.RawMessage
		Accepted, Approval, Unchanged json.RawMessage
		Confirmation                  map[string]string
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}

	// Compare the helpers and PatchCVM against the same wire bodies. Reuse
	// the client through confirmation so any leaked headers fail the next step.
	type step struct {
		body     json.RawMessage
		headers  map[string]string
		status   int
		response json.RawMessage
	}
	steps := []step{
		{shared.Resources, nil, 202, shared.Accepted},
		{shared.Visibility, nil, 202, shared.Accepted},
		{shared.Resources, nil, 202, shared.Accepted},
		{shared.Visibility, nil, 202, shared.Accepted},
		{shared.GPU, nil, 202, shared.Accepted},
		{shared.Visibility, map[string]string{"X-Prepare-Only": "true"}, 465, shared.Approval},
		{json.RawMessage("{}"), shared.Confirmation, 202, shared.Accepted},
		{shared.Visibility, nil, 200, shared.Unchanged},
	}
	const baseURL = "https://example.test/api/v1"
	transport := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if len(steps) == 0 || req.Method != "PATCH" || req.URL.String() != baseURL+"/cvms/"+shared.ID {
			t.Fatalf("unexpected request: %s %s", req.Method, req.URL)
		}
		want := steps[0]
		steps = steps[1:]
		if version := req.Header.Get("X-Phala-Version"); version != shared.Version {
			t.Fatalf("X-Phala-Version = %q, want %q", version, shared.Version)
		}
		for _, key := range []string{"X-Prepare-Only", "X-Compose-Hash", "X-Transaction-Hash"} {
			if got := req.Header.Get(key); got != want.headers[key] {
				t.Fatalf("%s = %q, want %q", key, got, want.headers[key])
			}
		}
		defer req.Body.Close()
		data, err := io.ReadAll(req.Body)
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		if err := json.Unmarshal(data, &body); err != nil {
			t.Fatal(err)
		}
		assertBody(t, body, string(want.body))
		return fakeReply{status: want.status, body: string(want.response)}.response(req), nil
	})
	client, err := NewClient(WithAPIKey("test-key"), WithBaseURL(baseURL), WithHTTPClient(&http.Client{Transport: transport}))
	if err != nil {
		t.Fatal(err)
	}

	ctx, id := t.Context(), shared.ID
	resources := UpdateResourcesRequest{VCPU: Int(4), Memory: Int(8192), DiskSize: Int(60), AllowRestart: Bool(true)}
	visibility := UpdateVisibilityRequest{PublicSysinfo: Bool(true), PublicLogs: Bool(false), PublicTcbinfo: Bool(false)}
	resized, err := client.UpdateCVMResources(ctx, id, &resources)
	if err != nil || resized.CorrelationID != "corr-1" || resized.Status != "in_progress" {
		t.Fatalf("resize = %+v, err = %v", resized, err)
	}
	updated, err := client.UpdateCVMVisibility(ctx, id, &visibility)
	if err != nil || updated.CorrelationID != "corr-1" || updated.Status != "in_progress" {
		t.Fatalf("visibility = %+v, err = %v", updated, err)
	}
	flags := PatchCVMRequest{PublicSysinfo: visibility.PublicSysinfo, PublicLogs: visibility.PublicLogs, PublicTcbinfo: visibility.PublicTcbinfo}
	for _, patch := range []PatchCVMRequest{
		{VCPU: resources.VCPU, Memory: resources.Memory, DiskSize: resources.DiskSize},
		flags,
		{InstanceType: String("h200.small"), GPUs: &GPUConfig{AttachMode: String("all")}},
	} {
		result, err := client.PatchCVM(ctx, id, &patch)
		if err != nil || result.RequiresOnChainHash || result.CorrelationID != "corr-1" {
			t.Fatalf("patch = %+v, err = %v", result, err)
		}
	}

	prepare := flags
	prepare.PrepareOnly = true
	prepared, err := client.PatchCVM(ctx, id, &prepare)
	if err != nil || !prepared.RequiresOnChainHash || prepared.CommitToken != "commit-1" ||
		prepared.KMSInfo == nil || prepared.KMSInfo.KMSContractAddress == nil || *prepared.KMSInfo.KMSContractAddress != "0x1234" {
		t.Fatalf("prepare = %+v, err = %v", prepared, err)
	}
	confirmed, err := client.ConfirmCVMPatch(ctx, id, &ConfirmCVMPatchRequest{
		ComposeHash:     prepared.ComposeHash,
		TransactionHash: shared.Confirmation["X-Transaction-Hash"],
	})
	if err != nil || confirmed.CorrelationID != "corr-1" {
		t.Fatalf("confirm = %+v, err = %v", confirmed, err)
	}
	unchanged, err := client.PatchCVM(ctx, id, &flags)
	if err != nil || unchanged.RequiresOnChainHash || unchanged.Status != "no_change" || unchanged.CorrelationID != "" {
		t.Fatalf("unchanged = %+v, err = %v", unchanged, err)
	}
	if len(steps) != 0 {
		t.Fatalf("%d expected requests not sent", len(steps))
	}
}
