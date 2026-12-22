package phala

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestIssueCVMSSHCertificate(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/cvms/cvm_123/ssh-certificates" {
			t.Errorf("request = %s %s", r.Method, r.URL.Path)
		}
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode request: %v", err)
		}
		if body["public_key"] != "ssh-ed25519 AAAA test" {
			t.Errorf("public_key = %q", body["public_key"])
		}
		w.Write([]byte(`{"certificate":"ssh-ed25519-cert-v01@openssh.com AAAA","expires_at":"2026-12-17T12:00:00Z","app_id":"0123456789abcdef0123456789abcdef01234567","principal":"0123456789abcdef0123456789abcdef01234567","principal_type":"app_id","key_id":"ca-1"}`))
	}))
	defer server.Close()
	client, err := NewClient(WithBaseURL(server.URL))
	if err != nil {
		t.Fatal(err)
	}

	got, err := client.IssueCVMSSHCertificate(context.Background(), "cvm_123", "ssh-ed25519 AAAA test")
	if err != nil {
		t.Fatalf("IssueCVMSSHCertificate: %v", err)
	}
	if got.PrincipalType != "app_id" || got.Principal != got.AppID || got.KeyID != "ca-1" {
		t.Fatalf("response = %+v", got)
	}
}

func TestIssueCVMSSHCertificatePropagatesForbidden(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		w.Write([]byte(`{"detail":"not authorized"}`))
	}))
	defer server.Close()
	client, err := NewClient(WithBaseURL(server.URL))
	if err != nil {
		t.Fatal(err)
	}

	if _, err := client.IssueCVMSSHCertificate(context.Background(), "cvm_123", "ssh-ed25519 AAAA test"); err == nil {
		t.Fatal("expected forbidden API error")
	}
}
