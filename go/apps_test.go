package phala

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGetAppAttestationDecodesTypedResponse(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Errorf("method = %q, want GET", r.Method)
		}
		if r.URL.Path != "/apps/app-123/attestations" {
			t.Errorf("path = %q, want /apps/app-123/attestations", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{
			"app_id":"app-123",
			"contract_address":"",
			"kms_info":{
				"contract_address":"",
				"chain_id":null,
				"policy_chain_id":8453,
				"policy_contract_address":"0x1234567890abcdef1234567890abcdef12345678",
				"version":"v0.5.8",
				"url":"https://kms.example.com",
				"gateway_app_id":null,
				"gateway_app_url":"https://gateway.example.com",
				"kms_type":"phala"
			},
			"instances":[{
				"vm_uuid":"vm-1",
				"name":"cvm-1",
				"mr_config_id":"0xmrconfigid",
				"tcb_info":{
					"mrtd":"mrtd",
					"rtmr0":"rtmr0",
					"rtmr1":"rtmr1",
					"rtmr2":"rtmr2",
					"rtmr3":"rtmr3",
					"event_log":[],
					"app_compose":"{}"
				}
			}],
			"kms_guest_agent_info":null,
			"gateway_guest_agent_info":null,
			"qemu_version":null
		}`))
	}))
	defer srv.Close()

	client, err := NewClient(WithAPIKey("k"), WithBaseURL(srv.URL))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	result, err := client.GetAppAttestation(context.Background(), "app-123")
	if err != nil {
		t.Fatalf("GetAppAttestation: %v", err)
	}
	if result.AppID != "app-123" {
		t.Errorf("AppID = %q, want app-123", result.AppID)
	}
	if info := result.KMSInfo; info.ChainID != nil || info.ContractAddress != "" {
		t.Errorf("Cloud attestation KMS identity = (%v, %q), want (nil, empty)", info.ChainID, info.ContractAddress)
	}
	if info := result.KMSInfo; info.PolicyChainID == nil || *info.PolicyChainID != 8453 ||
		info.PolicyContractAddress == nil || *info.PolicyContractAddress != "0x1234567890abcdef1234567890abcdef12345678" {
		t.Errorf("KMS policy fields missing or incorrect: %+v", info)
	}
	if len(result.Instances) != 1 {
		t.Fatalf("instances len = %d, want 1", len(result.Instances))
	}
	if result.Instances[0].MRConfigID == nil || *result.Instances[0].MRConfigID != "0xmrconfigid" {
		t.Errorf("MRConfigID = %v, want 0xmrconfigid", result.Instances[0].MRConfigID)
	}
	if result.Instances[0].TCBInfo == nil || result.Instances[0].TCBInfo.RTMR3 != "rtmr3" {
		t.Errorf("TCBInfo.RTMR3 = %v, want rtmr3", result.Instances[0].TCBInfo)
	}
}

func TestCreateAppInstance(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			t.Errorf("method = %q, want POST", r.Method)
		}
		if r.URL.Path != "/apps/app-123/instances" {
			t.Errorf("path = %q, want /apps/app-123/instances", r.URL.Path)
		}

		var body CreateAppInstanceRequest
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		if body.Name == nil || *body.Name != "redis-0" {
			t.Errorf("name = %v, want redis-0", body.Name)
		}
		if body.Node == nil || *body.Node != "physical-node-5" {
			t.Errorf("node = %v, want physical-node-5", body.Node)
		}
		if body.DockerComposeFile == nil || *body.DockerComposeFile != "services:\n  app:\n    image: nginx" {
			t.Errorf("docker_compose_file = %v", body.DockerComposeFile)
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id":       "cvm-456",
			"name":     "instance-1",
			"resource": map[string]any{"instance_type": "cpu-2"},
			"status":   "running",
		})
	}))
	defer srv.Close()

	client, err := NewClient(WithAPIKey("k"), WithBaseURL(srv.URL))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	dockerCompose := "services:\n  app:\n    image: nginx"
	node := "physical-node-5"
	name := "redis-0"
	result, err := client.CreateAppInstance(context.Background(), "app-123", &CreateAppInstanceRequest{
		Name:              &name,
		Node:              &node,
		DockerComposeFile: &dockerCompose,
	})
	if err != nil {
		t.Fatalf("CreateAppInstance: %v", err)
	}
	if result.ID != "cvm-456" {
		t.Errorf("ID = %q, want cvm-456", result.ID)
	}
	if result.Status != "running" {
		t.Errorf("Status = %q, want running", result.Status)
	}
}

func TestCreateAppInstanceDecodesReplicaVM(t *testing.T) {
	client, _ := recordingServer(t, http.StatusOK, `{
		"id":"cvm-456",
		"name":"instance-1",
		"status":"starting",
		"teepod_id":11,
		"app_id":"app-123",
		"vcpu":2,
		"memory":4096,
		"disk_size":40,
		"created_at":"2026-01-01T00:00:00Z",
		"finality_wait":{"operation":"create","correlation_id":"corr-1","phase":"awaiting_finality","stage":"submitted","transaction":null,"finality":{"block_tag":"safe","policy_block_number":1,"blocks_remaining":2,"eta_seconds":30}}
	}`)
	got, err := client.CreateAppInstance(context.Background(), "app-123", &CreateAppInstanceRequest{})
	if err != nil {
		t.Fatalf("CreateAppInstance: %v", err)
	}
	if got.TeepodID != 11 || got.VCPU != 2 || got.Memory != 4096 || got.DiskSize != 40 {
		t.Fatalf("replica fields = %+v", got)
	}
	if got.FinalityWait == nil || got.FinalityWait.CorrelationID != "corr-1" {
		t.Fatalf("finality_wait = %+v", got.FinalityWait)
	}
}

func TestCreateAppInstanceSendsOSImageAndURLs(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"id":"cvm-456","name":"instance-1","resource":{"instance_type":"cpu-2"},"status":"running"}`)
	osImage := "dstack-0.5.5"
	_, err := client.CreateAppInstance(context.Background(), "app-123", &CreateAppInstanceRequest{
		OSImage:     &osImage,
		KMSURLs:     []string{"https://kms.example"},
		GatewayURLs: []string{"https://gw.example"},
	})
	if err != nil {
		t.Fatalf("CreateAppInstance: %v", err)
	}
	assertBody(t, (*seen)[0].body, `{
		"os_image": "dstack-0.5.5",
		"kms_urls": ["https://kms.example"],
		"gateway_urls": ["https://gw.example"]
	}`)
}

// TestRedeployAppRevision covers the SDK method used by the Terraform
// provider's members-mode update path: redeploy a revision across a set
// of vm_uuids by POSTing /apps/{id}/revisions/{rev}/redeploy.
func TestRedeployAppRevision(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			t.Errorf("method = %q, want POST", r.Method)
		}
		if r.URL.Path != "/apps/app-1/revisions/rev_42/redeploy" {
			t.Errorf("path = %q, want /apps/app-1/revisions/rev_42/redeploy", r.URL.Path)
		}
		var body RedeployAppRevisionRequest
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode body: %v", err)
		}
		if len(body.VMUUIDs) != 2 || body.VMUUIDs[0] != "vm-a" || body.VMUUIDs[1] != "vm-b" {
			t.Errorf("vm_uuids = %v, want [vm-a vm-b]", body.VMUUIDs)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"message":"ok"}`))
	}))
	defer srv.Close()

	client, err := NewClient(WithBaseURL(srv.URL), WithAPIKey("test"))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	if err := client.RedeployAppRevision(context.Background(), "app-1", "rev_42",
		&RedeployAppRevisionRequest{VMUUIDs: []string{"vm-a", "vm-b"}}); err != nil {
		t.Fatalf("RedeployAppRevision: %v", err)
	}
}

// redeployBodyServer records the raw JSON body of a redeploy request so
// tests can assert which fields are present on the wire.
func redeployBodyServer(t *testing.T, wantPath string, raw *map[string]any) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" {
			t.Errorf("method = %q, want POST", r.Method)
		}
		if r.URL.Path != wantPath {
			t.Errorf("path = %q, want %s", r.URL.Path, wantPath)
		}
		*raw = map[string]any{}
		if err := json.NewDecoder(r.Body).Decode(raw); err != nil && err != io.EOF {
			t.Fatalf("decode body: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"message":"Revision redeploy initiated","correlation_id":"corr-1","status":"in_progress"}`))
	}))
}

func TestRedeployAppRevisionEncryptedEnv(t *testing.T) {
	cases := []struct {
		name    string
		env     string
		wantEnv bool
	}{
		{"set", "deadbeef", true},
		{"empty is omitted", "", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var raw map[string]any
			srv := redeployBodyServer(t, "/apps/app-1/revisions/rev_42/redeploy", &raw)
			defer srv.Close()
			client, err := NewClient(WithBaseURL(srv.URL), WithAPIKey("test"))
			if err != nil {
				t.Fatalf("NewClient: %v", err)
			}
			err = client.RedeployAppRevision(context.Background(), "app-1", "rev_42",
				&RedeployAppRevisionRequest{VMUUIDs: []string{"vm-a"}, EncryptedEnv: tc.env})
			if err != nil {
				t.Fatalf("RedeployAppRevision: %v", err)
			}
			got, present := raw["encrypted_env"]
			if present != tc.wantEnv {
				t.Fatalf("encrypted_env present = %v, want %v (body %v)", present, tc.wantEnv, raw)
			}
			if tc.wantEnv && got != tc.env {
				t.Errorf("encrypted_env = %v, want %q", got, tc.env)
			}
		})
	}
}

func TestRedeployCVMRevision(t *testing.T) {
	const uuid = "123e4567-e89b-12d3-a456-426614174000"
	cases := []struct {
		name    string
		req     *RedeployCVMRevisionRequest
		wantEnv bool
	}{
		{"env set", &RedeployCVMRevisionRequest{EncryptedEnv: "deadbeef"}, true},
		{"env empty is omitted", &RedeployCVMRevisionRequest{}, false},
		{"nil request", nil, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var raw map[string]any
			srv := redeployBodyServer(t, "/cvms/"+uuid+"/revisions/rev_42/redeploy", &raw)
			defer srv.Close()
			client, err := NewClient(WithBaseURL(srv.URL), WithAPIKey("test"))
			if err != nil {
				t.Fatalf("NewClient: %v", err)
			}
			resp, err := client.RedeployCVMRevision(context.Background(), uuid, "rev_42", tc.req)
			if err != nil {
				t.Fatalf("RedeployCVMRevision: %v", err)
			}
			if resp.CorrelationID != "corr-1" {
				t.Errorf("CorrelationID = %q, want corr-1", resp.CorrelationID)
			}
			if _, present := raw["encrypted_env"]; present != tc.wantEnv {
				t.Fatalf("encrypted_env present = %v, want %v (body %v)", present, tc.wantEnv, raw)
			}
			if tc.wantEnv && raw["encrypted_env"] != "deadbeef" {
				t.Errorf("encrypted_env = %v, want deadbeef", raw["encrypted_env"])
			}
		})
	}
}

func TestRedeployAppRevisionAllowEnvMismatch(t *testing.T) {
	cases := []struct {
		name      string
		allow     bool
		wantAllow bool
	}{
		{"true is sent", true, true},
		{"false is omitted", false, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var raw map[string]any
			srv := redeployBodyServer(t, "/apps/app-1/revisions/rev_42/redeploy", &raw)
			defer srv.Close()
			client, err := NewClient(WithBaseURL(srv.URL), WithAPIKey("test"))
			if err != nil {
				t.Fatalf("NewClient: %v", err)
			}
			err = client.RedeployAppRevision(context.Background(), "app-1", "rev_42",
				&RedeployAppRevisionRequest{VMUUIDs: []string{"vm-a"}, AllowEnvMismatch: tc.allow})
			if err != nil {
				t.Fatalf("RedeployAppRevision: %v", err)
			}
			got, present := raw["allow_env_mismatch"]
			if present != tc.wantAllow {
				t.Fatalf("allow_env_mismatch present = %v, want %v (body %v)", present, tc.wantAllow, raw)
			}
			if tc.wantAllow && got != true {
				t.Errorf("allow_env_mismatch = %v, want true", got)
			}
		})
	}
}

func TestRedeployCVMRevisionAllowEnvMismatch(t *testing.T) {
	const uuid = "123e4567-e89b-12d3-a456-426614174000"
	cases := []struct {
		name      string
		req       *RedeployCVMRevisionRequest
		wantAllow bool
	}{
		{"true is sent", &RedeployCVMRevisionRequest{AllowEnvMismatch: true}, true},
		{"false is omitted", &RedeployCVMRevisionRequest{}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var raw map[string]any
			srv := redeployBodyServer(t, "/cvms/"+uuid+"/revisions/rev_42/redeploy", &raw)
			defer srv.Close()
			client, err := NewClient(WithBaseURL(srv.URL), WithAPIKey("test"))
			if err != nil {
				t.Fatalf("NewClient: %v", err)
			}
			if _, err := client.RedeployCVMRevision(context.Background(), uuid, "rev_42", tc.req); err != nil {
				t.Fatalf("RedeployCVMRevision: %v", err)
			}
			got, present := raw["allow_env_mismatch"]
			if present != tc.wantAllow {
				t.Fatalf("allow_env_mismatch present = %v, want %v (body %v)", present, tc.wantAllow, raw)
			}
			if tc.wantAllow && got != true {
				t.Errorf("allow_env_mismatch = %v, want true", got)
			}
		})
	}
}

func TestReplicaVMManifestVersionAcceptsNumberAndString(t *testing.T) {
	// The backend returns manifest_version as a JSON number (2) for legacy
	// composes and as a JSON string ("3") for dstack 0.6.0+ composes.
	// A JSON null is kept verbatim as the 4-byte value `null` by
	// json.RawMessage, so len==0 only means the field was absent.
	for _, tc := range []struct {
		name    string
		payload string
		want    string
	}{
		{"legacy number", `{"id":"vm-1","name":"vm","status":"running","teepod_id":1,"app_id":"app-1","vcpu":2,"memory":4096,"disk_size":40,"created_at":"2026-01-01T00:00:00Z","manifest_version":2}`, "2"},
		{"string", `{"id":"vm-1","name":"vm","status":"running","teepod_id":1,"app_id":"app-1","vcpu":2,"memory":4096,"disk_size":40,"created_at":"2026-01-01T00:00:00Z","manifest_version":"3"}`, `"3"`},
		{"absent", `{"id":"vm-1","name":"vm","status":"running","teepod_id":1,"app_id":"app-1","vcpu":2,"memory":4096,"disk_size":40,"created_at":"2026-01-01T00:00:00Z"}`, ""},
		{"null is kept verbatim", `{"id":"vm-1","name":"vm","status":"running","teepod_id":1,"app_id":"app-1","vcpu":2,"memory":4096,"disk_size":40,"created_at":"2026-01-01T00:00:00Z","manifest_version":null}`, "null"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var vm ReplicaVM
			if err := json.Unmarshal([]byte(tc.payload), &vm); err != nil {
				t.Fatalf("unmarshal ReplicaVM: %v", err)
			}
			if string(vm.ManifestVersion) != tc.want {
				t.Fatalf("ReplicaVM.ManifestVersion = %s, want %s", vm.ManifestVersion, tc.want)
			}

			legacyPayload := strings.Replace(tc.payload, `"id":"vm-1"`, `"id":1`, 1)
			var vmLegacy ReplicaVMV20260121
			if err := json.Unmarshal([]byte(legacyPayload), &vmLegacy); err != nil {
				t.Fatalf("unmarshal ReplicaVMV20260121: %v", err)
			}
			if string(vmLegacy.ManifestVersion) != tc.want {
				t.Fatalf("ReplicaVMV20260121.ManifestVersion = %s, want %s", vmLegacy.ManifestVersion, tc.want)
			}
		})
	}
}
