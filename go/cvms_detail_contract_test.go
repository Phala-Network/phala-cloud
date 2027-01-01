package phala

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func TestSharedCVMResponses(t *testing.T) {
	raw, err := os.ReadFile("../test-vectors/cvm_responses.json")
	if err != nil {
		t.Fatal(err)
	}
	var shared struct {
		Detail         json.RawMessage
		Replica        json.RawMessage
		SNPAttestation json.RawMessage `json:"snp_attestation"`
	}
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}

	client, _ := recordingServer(t, http.StatusOK, string(shared.Detail))
	info, err := client.GetCVMInfoWithOptions(t.Context(), "cvm_ykL5lbAn", &GetCVMInfoOptions{IncludeCompose: boolPointer(true)})
	if err != nil {
		t.Fatal(err)
	}
	// Go ignores undeclared response fields, so a successful decode alone is not enough.
	encoded, err := json.Marshal(info)
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatal(err)
	}
	assertBody(t, decoded, string(shared.Detail))

	client, _ = recordingServer(t, http.StatusOK, string(shared.Replica))
	instance, err := client.CreateAppInstance(t.Context(), "app_1", &CreateAppInstanceRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if instance.ID != "cvm_a1b2c3d4" || string(instance.ManifestVersion) != `"3"` {
		t.Fatalf("replica = %+v", instance)
	}

	client, _ = recordingServer(t, http.StatusOK, string(shared.SNPAttestation))
	report, err := client.GetCVMAttestation(t.Context(), "cvm_ykL5lbAn")
	if err != nil {
		t.Fatal(err)
	}
	tcb := report.TCBInfo
	if tcb == nil || tcb.AppCompose != "{}" || tcb.EventLog == nil {
		t.Fatalf("missing SEV-SNP guest data: %+v", tcb)
	}
	// The existing Go string fields use their zero value for absent TDX measurements.
	if tcb.MRTD != "" || tcb.RTMR0 != "" || tcb.RTMR1 != "" || tcb.RTMR2 != "" || tcb.RTMR3 != "" || tcb.RootfsHash != nil {
		t.Fatalf("unexpected SEV-SNP measurements: %+v", tcb)
	}
}

func TestCVMDetailVersionAndOptions(t *testing.T) {
	var version, query string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		version, query = r.Header.Get("X-Phala-Version"), r.URL.RawQuery
		if r.URL.Path != "/cvms/id" {
			t.Errorf("path = %q", r.URL.Path)
		}
		if version == "2026-06-23" {
			fmt.Fprint(w, `{"id":"id","resource":{"memory_in_gb":1.5},"compose_file":{"name":"legacy-app"}}`)
			return
		}
		if version != DefaultAPIVersion {
			t.Errorf("unexpected version %q", version)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if r.URL.Query().Get("include_compose") == "true" {
			fmt.Fprint(w, `{"id":"id","resource":{"memory_in_mb":1537},"compose_file":{"name":"app"},"gpu":{"product_id":"10de:2331","gpus":2,"cc_mode":{"expected":"on"}}}`)
			return
		}
		fmt.Fprint(w, `{"id":"id","resource":{"memory_in_mb":1537},"gpu":{"product_id":null,"gpus":2,"cc_mode":{"expected":"devtools"}},"dapp_dashboard_url":null,"syslog_endpoint":"syslog://host"}`)
	}))
	defer server.Close()
	client, _ := NewClient(WithAPIKey("key"), WithBaseURL(server.URL), WithAPIVersion("2026-06-23"))
	var method func(context.Context, string) (*CVMInfo, error) = client.GetCVMInfo
	info, err := method(context.Background(), "id")
	if err != nil {
		t.Fatal(err)
	}
	if version != "2026-06-23" || query != "" {
		t.Fatalf("version=%q query=%q", version, query)
	}
	legacyCompose, ok := info.ComposeFile.(map[string]any)
	if !ok || legacyCompose["name"] != "legacy-app" || info.Resource.MemoryInGB == nil || *info.Resource.MemoryInGB != 1.5 || info.GPU != nil {
		t.Fatalf("legacy info = %#v", info)
	}
	client, _ = NewClient(WithAPIKey("key"), WithBaseURL(server.URL))
	for _, tc := range []struct {
		option *bool
		want   string
	}{{nil, ""}, {boolPointer(true), "include_compose=true"}, {boolPointer(false), "include_compose=false"}} {
		info, err = client.GetCVMInfoWithOptions(context.Background(), "id", &GetCVMInfoOptions{IncludeCompose: tc.option})
		if err != nil {
			t.Fatal(err)
		}
		if version != DefaultAPIVersion || query != tc.want {
			t.Fatalf("version=%q query=%q want=%q", version, query, tc.want)
		}
		if tc.want == "include_compose=true" {
			compose, ok := info.ComposeFile.(map[string]any)
			if !ok || compose["name"] != "app" || info.GPU == nil || info.GPU.ProductID == nil || *info.GPU.ProductID != "10de:2331" || info.GPU.CCMode.Expected != "on" {
				t.Fatalf("included detail = %#v", info)
			}
		} else if info.ComposeFile != nil || info.Resource.MemoryInMB == nil || *info.Resource.MemoryInMB != 1537 || info.GPU == nil || info.GPU.ProductID != nil || info.GPU.GPUs != 2 || info.GPU.CCMode.Expected != "devtools" || info.DappDashboardURL != nil || info.SyslogEndpoint == nil || *info.SyslogEndpoint != "syslog://host" {
			t.Fatalf("detail = %#v for %q", info, tc.want)
		}
	}
}

func boolPointer(v bool) *bool { return &v }

func TestCVMGPUStatus(t *testing.T) {
	response := `{"observed":[{"slot":"0000:01:00.0","cc_mode":"unknown"}]}`
	statusCode := http.StatusOK
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/cvms/id/gpu-status" || r.Header.Get("X-Phala-Version") != "2026-11-11" {
			t.Errorf("path=%q version=%q", r.URL.Path, r.Header.Get("X-Phala-Version"))
		}
		w.WriteHeader(statusCode)
		fmt.Fprint(w, response)
	}))
	defer server.Close()
	client, _ := NewClient(WithAPIKey("key"), WithBaseURL(server.URL), WithAPIVersion("2026-11-11"))
	status, err := client.GetCVMGPUStatus(context.Background(), "id")
	if err != nil || len(status.Observed) != 1 || status.Observed[0].CCMode != "unknown" || status.Observed[0].Slot != "0000:01:00.0" {
		t.Fatalf("status=%#v err=%v", status, err)
	}
	response = `{"observed":null}`
	status, err = client.GetCVMGPUStatus(context.Background(), "id")
	if err != nil || status.Observed != nil {
		t.Fatalf("status=%#v err=%v", status, err)
	}
	statusCode = http.StatusNotFound
	_, err = client.GetCVMGPUStatus(context.Background(), "id")
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.StatusCode != 404 {
		t.Fatalf("error = %v", err)
	}
}

func TestCVMInfoManifestVersionAcceptsNumberAndString(t *testing.T) {
	// The backend returns manifest_version as a JSON number (2) for legacy
	// composes and as a JSON string ("3") for dstack 0.6.0+ composes.
	// A JSON null is kept verbatim as the 4-byte value `null` by
	// json.RawMessage, so len==0 only means the field was absent.
	for _, tc := range []struct {
		name    string
		payload string
		want    string
	}{
		{"legacy number", `{"name":"app","resource":{},"status":"running","manifest_version":2}`, "2"},
		{"string", `{"name":"app","resource":{},"status":"running","manifest_version":"3"}`, `"3"`},
		{"absent", `{"name":"app","resource":{},"status":"running"}`, ""},
		{"null is kept verbatim", `{"name":"app","resource":{},"status":"running","manifest_version":null}`, "null"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var info CVMInfo
			if err := json.Unmarshal([]byte(tc.payload), &info); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if string(info.ManifestVer) != tc.want {
				t.Fatalf("ManifestVer = %s, want %s", info.ManifestVer, tc.want)
			}
		})
	}
}
