package phala

import (
	"context"
	"net/http"
	"testing"
)

func TestGetBillingBalance(t *testing.T) {
	for _, tt := range []struct {
		name    string
		payload string
		balance string
		legacy  bool
	}{
		{"ledger", `{"balance":"3.379184","granted_balance":"0","is_post_paid":false,"outstanding_amount":"1","tier":"LEVEL_1"}`, "3.379184", true},
		{"stale", `{"balance":"2.379184","balance_status":"available","balance_mode":"one_balance","currency":"USD","workspace_balance":"3.379184","granted_balance":"0","billing_mode":"prepaid_auto_topup","outstanding_debt":"1","unbilled_amount":null,"tier":"LEVEL_1","is_stale":true,"read_at":"2026-01-01T00:00:00Z"}`, "2.379184", false},
		{"unavailable", `{"balance":null,"balance_status":"unavailable","balance_mode":"one_balance","currency":"USD","workspace_balance":"3.379184","granted_balance":"0","billing_mode":"post_paid","outstanding_debt":null,"unbilled_amount":"1","tier":"ENTERPRISE","is_stale":false,"read_at":"2026-01-01T00:00:00Z"}`, "", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			client, seen := recordingServer(t, http.StatusOK, tt.payload)
			result, err := client.GetBillingBalance(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if len(*seen) != 1 || (*seen)[0].path != "/billing/balance" || (*seen)[0].header.Get("X-Phala-Version") != DefaultAPIVersion {
				t.Fatalf("unexpected request: %+v", *seen)
			}
			if (result.BalanceStatus == nil) != tt.legacy || (result.Balance == nil) != (tt.balance == "") || result.Balance != nil && *result.Balance != tt.balance {
				t.Fatalf("unexpected balance: %+v", result)
			}
			if tt.legacy && (result.WorkspaceBalance != nil || result.IsPostPaid == nil || *result.IsPostPaid) {
				t.Fatalf("unexpected ledger fields: %+v", result)
			}
			if !tt.legacy && (*result.IsStale != (tt.name == "stale") || (result.OutstandingDebt == nil) != (tt.name == "unavailable")) {
				t.Fatalf("unexpected snapshot fields: %+v", result)
			}
		})
	}
}

func TestGetBillingBalanceErrors(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusForbidden} {
		client, _ := recordingServer(t, status, `{"balance":null,"balance_status":"unavailable"}`)
		if result, err := client.GetBillingBalance(context.Background()); err == nil || result != nil {
			t.Fatalf("status %d: expected error, got %+v", status, result)
		}
	}
}

func TestMissingAuthCreditsAreNotZero(t *testing.T) {
	client, _ := recordingServer(t, http.StatusOK, `{"workspace":{"tier":"LEVEL_1"}}`)
	me, err := client.GetCurrentUser(context.Background())
	if err != nil || me.Workspace.Tier != "LEVEL_1" || me.Credits.Balance != nil || me.Credits.IsPostPaid != nil {
		t.Fatalf("unexpected auth: %+v, %v", me, err)
	}
}
