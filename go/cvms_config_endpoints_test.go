package phala

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestGetCVMInfoDecodesSSHFinalityAndNodeID(t *testing.T) {
	client, _ := recordingServer(t, http.StatusOK, `{
		"id":"cvm-1",
		"name":"app",
		"status":"running",
		"resource":{},
		"enabled_ssh_access":true,
		"node_info":{"object_type":"node","id":7,"node_id":42},
		"kms_info":{"block_tag":"finalized","finality_eta_seconds":12},
		"finality_wait":{"operation":"update","correlation_id":"corr-2","phase":"applying","stage":"applying","transaction":null,"finality":{"block_tag":null,"policy_block_number":null,"blocks_remaining":null,"eta_seconds":null}},
		"finality_failure":{"operation":"update","correlation_id":"corr-old","failure_reason":"timeout","failed_at":"2026-01-02T00:00:00Z"}
	}`)
	got, err := client.GetCVMInfo(context.Background(), "cvm-1")
	if err != nil {
		t.Fatalf("GetCVMInfo: %v", err)
	}
	if !got.EnabledSSHAccess {
		t.Fatal("EnabledSSHAccess = false, want true")
	}
	if got.NodeInfo == nil || got.NodeInfo.NodeID == nil || *got.NodeInfo.NodeID != 42 {
		t.Fatalf("node_id = %+v", got.NodeInfo)
	}
	if got.KMSInfo == nil || got.KMSInfo.BlockTag == nil || *got.KMSInfo.BlockTag != "finalized" || got.KMSInfo.FinalityETASeconds == nil || *got.KMSInfo.FinalityETASeconds != 12 {
		t.Fatalf("kms_info = %+v", got.KMSInfo)
	}
	if got.FinalityWait == nil || got.FinalityWait.CorrelationID != "corr-2" {
		t.Fatalf("finality_wait = %+v", got.FinalityWait)
	}
	if got.FinalityFailure == nil || got.FinalityFailure.FailureReason != "timeout" {
		t.Fatalf("finality_failure = %+v", got.FinalityFailure)
	}
}

func TestGetCVMAnnotations(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"annotations":{"tier":"fast"}}`)
	got, err := client.GetCVMAnnotations(context.Background(), "cvm-1")
	if err != nil {
		t.Fatal(err)
	}
	if r := (*seen)[0]; r.method != "GET" || r.path != "/cvms/cvm-1/annotations" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	if !reflect.DeepEqual(got.Annotations, map[string]string{"tier": "fast"}) {
		t.Fatalf("annotations = %v", got.Annotations)
	}
}

func TestUpdateCVMAnnotationsSendsAnEmptyMapToClear(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"annotations":{}}`)
	got, err := client.UpdateCVMAnnotations(context.Background(), "cvm-1", map[string]string{})
	if err != nil {
		t.Fatal(err)
	}
	r := (*seen)[0]
	if r.method != "PUT" || r.path != "/cvms/cvm-1/annotations" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	assertBody(t, r.body, `{"annotations": {}}`)
	if got.Annotations == nil || len(got.Annotations) != 0 {
		t.Fatalf("annotations = %v", got.Annotations)
	}
}

func TestSetAppLaunchTokenLetsTheAPIGenerateOne(t *testing.T) {
	hash := strings.Repeat("ab", 32)
	client, seen := recordingServer(t, http.StatusOK, `{"launch_token":"tok","launch_token_hash":"`+hash+`"}`)
	got, err := client.SetAppLaunchToken(context.Background(), "abc123", nil)
	if err != nil {
		t.Fatal(err)
	}
	r := (*seen)[0]
	if r.method != "POST" || r.path != "/apps/abc123/launch-token" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	assertBody(t, r.body, `{}`)
	if got.LaunchToken != "tok" || got.LaunchTokenHash != hash {
		t.Fatalf("resp = %+v", got)
	}
}

func TestSetAppLaunchTokenSendsACallerToken(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"launch_token":"x","launch_token_hash":"y"}`)
	token := strings.Repeat("t", 32)
	if _, err := client.SetAppLaunchToken(context.Background(), "abc123", &SetAppLaunchTokenRequest{LaunchToken: &token}); err != nil {
		t.Fatal(err)
	}
	assertBody(t, (*seen)[0].body, `{"launch_token": "`+token+`"}`)
}

func TestGetAppLaunchTokenStatus(t *testing.T) {
	hash := strings.Repeat("cd", 32)
	client, seen := recordingServer(t, http.StatusOK, `{"state":"changing","change_target":"token","target_hash":"`+hash+`","cvm_total":1,"cvm_applied":0,"cvms":[{"vm_uuid":"u1","name":"web","requires_token":false,"at_target":false,"has_staged_change":true,"launch_token_hash":null,"staged_launch_token_hash":"`+hash+`"}]}`)
	got, err := client.GetAppLaunchTokenStatus(context.Background(), "abc123")
	if err != nil {
		t.Fatal(err)
	}
	if r := (*seen)[0]; r.method != "GET" || r.path != "/apps/abc123/launch-token" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	if got.State != "changing" || got.CVMTotal != 1 || len(got.CVMs) != 1 || !got.CVMs[0].HasStagedChange {
		t.Fatalf("status = %+v", got)
	}
	if got.CVMs[0].RequiresToken == nil || *got.CVMs[0].RequiresToken {
		t.Fatalf("requires_token = %v", got.CVMs[0].RequiresToken)
	}
}

func TestStageAppLaunchTokenKeepsTheDiff(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"target_hash":"h","dry_run":true,"cvms":[{"vm_uuid":"u1","name":"web","status":"preview","current_compose_hash":"a","preview_compose_hash":"b","needs_onchain_registration":false,"diff":"--- a"}]}`)
	got, err := client.StageAppLaunchToken(context.Background(), "abc123", StageAppLaunchTokenRequest{Target: LaunchTokenTargetNewest, DryRun: true})
	if err != nil {
		t.Fatal(err)
	}
	r := (*seen)[0]
	if r.method != "POST" || r.path != "/apps/abc123/launch-token/stage" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	assertBody(t, r.body, `{"target": "newest", "dry_run": true}`)
	if len(got.CVMs) != 1 || got.CVMs[0].Diff == nil || *got.CVMs[0].Diff != "--- a" {
		t.Fatalf("resp = %+v", got)
	}
}

func TestCancelAppLaunchTokenChange(t *testing.T) {
	client, seen := recordingServer(t, http.StatusNoContent, ``)
	if err := client.CancelAppLaunchTokenChange(context.Background(), "abc123"); err != nil {
		t.Fatal(err)
	}
	if r := (*seen)[0]; r.method != "POST" || r.path != "/apps/abc123/launch-token/cancel" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
}

func TestGetCVMInitScripts(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"items":[
		{"slug":"docker_cleanup","selected":true,"selectable":true,"reason":null},
		{"slug":"env_merge","selected":false,"selectable":false,"reason":"not enabled"}
	]}`)
	got, err := client.GetCVMInitScripts(context.Background(), "cvm-1")
	if err != nil {
		t.Fatal(err)
	}
	if r := (*seen)[0]; r.method != "GET" || r.path != "/cvms/cvm-1/init-scripts" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	reason := "not enabled"
	want := []CVMInitScript{
		{Slug: InitScriptDockerCleanup, Selected: true, Selectable: true},
		{Slug: InitScriptEnvMerge, Reason: &reason},
	}
	if !reflect.DeepEqual(got.Items, want) {
		t.Fatalf("items = %+v", got.Items)
	}
}

func TestGetCVMInitScriptsHasCustomScripts(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{
		"items":[{"slug":"docker_cleanup","selected":true,"selectable":true,"reason":null}],
		"has_custom_scripts":true
	}`)
	got, err := client.GetCVMInitScripts(context.Background(), "cvm-1")
	if err != nil {
		t.Fatal(err)
	}
	if r := (*seen)[0]; r.method != "GET" || r.path != "/cvms/cvm-1/init-scripts" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	if !got.HasCustomScripts {
		t.Fatal("HasCustomScripts = false, want true")
	}
}

func TestGetManagedInitScripts(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{
		"items":[{
			"name":"future_script",
			"version":"0.0.3",
			"script":"echo hi",
			"hash":"aaa",
			"request_field":"init_scripts",
			"min_os_version":"0.6.0"
		}]
	}`)
	got, err := client.GetManagedInitScripts(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if r := (*seen)[0]; r.method != "GET" || r.path != "/managed-init-scripts" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	want := []ManagedInitScript{{
		Name:         "future_script",
		Version:      "0.0.3",
		Script:       "echo hi",
		Hash:         "aaa",
		RequestField: "init_scripts",
		MinOSVersion: "0.6.0",
	}}
	if !reflect.DeepEqual(got.Items, want) {
		t.Fatalf("items = %+v", got.Items)
	}
}

func TestProvisionCVMComposeFileUpdateSendsConfirmDataWipe(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"app_id":"app-1","compose_hash":"abc"}`)
	_, err := client.ProvisionCVMComposeFileUpdate(context.Background(), "cvm-1", &ProvisionComposeUpdateRequest{
		ComposeFile: ComposeFile{
			Name:              "my-app",
			DockerComposeFile: "services: {}",
		},
		ConfirmDataWipe: true,
	})
	if err != nil {
		t.Fatalf("ProvisionCVMComposeFileUpdate: %v", err)
	}
	if r := (*seen)[0]; r.method != "POST" || r.path != "/cvms/cvm-1/compose_file/provision" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	assertBody(t, (*seen)[0].body, `{
		"name": "my-app",
		"docker_compose_file": "services: {}",
		"confirm_data_wipe": true
	}`)
}

func TestProvisionCVMComposeFileUpdateSendsRequirements(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"app_id":"app-1","compose_hash":"abc"}`)
	_, err := client.ProvisionCVMComposeFileUpdate(context.Background(), "cvm-1", &ProvisionComposeUpdateRequest{
		ComposeFile: ComposeFile{
			Name:              "my-app",
			DockerComposeFile: "services: {}",
			Requirements:      &ComposeRequirements{EphemeralDataDisk: Bool(true)},
		},
		ConfirmDataWipe: true,
	})
	if err != nil {
		t.Fatalf("ProvisionCVMComposeFileUpdate: %v", err)
	}
	if r := (*seen)[0]; r.method != "POST" || r.path != "/cvms/cvm-1/compose_file/provision" {
		t.Fatalf("request = %s %s", r.method, r.path)
	}
	assertBody(t, (*seen)[0].body, `{
		"name": "my-app",
		"docker_compose_file": "services: {}",
		"requirements": {"ephemeral_data_disk": true},
		"confirm_data_wipe": true
	}`)
}

func TestProvisionCVMComposeFileUpdateKeepsUnknownComposeFields(t *testing.T) {
	var compose ComposeFile
	if err := json.Unmarshal([]byte(`{
		"name":"my-app",
		"docker_compose_file":"services: {}",
		"future_compose_key":"keep-me"
	}`), &compose); err != nil {
		t.Fatalf("unmarshal compose: %v", err)
	}
	client, seen := recordingServer(t, http.StatusOK, `{"app_id":"app-1","compose_hash":"abc"}`)
	_, err := client.ProvisionCVMComposeFileUpdate(context.Background(), "cvm-1", &ProvisionComposeUpdateRequest{
		ComposeFile: compose,
	})
	if err != nil {
		t.Fatalf("ProvisionCVMComposeFileUpdate: %v", err)
	}
	assertBody(t, (*seen)[0].body, `{
		"name": "my-app",
		"docker_compose_file": "services: {}",
		"future_compose_key": "keep-me"
	}`)
}
