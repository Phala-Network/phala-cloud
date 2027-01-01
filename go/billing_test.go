package phala

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

const legacyBalanceJSON = `{"balance":"3.379184","granted_balance":"0","is_post_paid":false,"outstanding_amount":"1","tier":"LEVEL_1"}`

const staleBalanceJSON = `{
	"balance":"-0.000078","balance_status":"available","balance_mode":"one_balance","currency":"USD",
	"workspace_balance":"3.379184","granted_balance":"0.500000","billing_mode":"prepaid_auto_topup",
	"outstanding_debt":"1","unbilled_amount":null,"tier":"LEVEL_1","is_stale":true,
	"read_at":"2026-01-01T00:00:00.123456+00:00"
}`

func TestGetBillingBalance(t *testing.T) {
	for _, tt := range []struct {
		name    string
		version string
		payload string
		want    BillingBalance
	}{
		{
			name: "ledger", version: "2026-11-11", payload: legacyBalanceJSON,
			want: BillingBalance{
				Balance: String("3.379184"), GrantedBalance: "0", Tier: "LEVEL_1",
				IsPostPaid: Bool(false), OutstandingAmount: String("1"),
			},
		},
		{
			name: "stale", payload: staleBalanceJSON,
			want: BillingBalance{
				Balance: String("-0.000078"), GrantedBalance: "0.500000", Tier: "LEVEL_1",
				BalanceStatus: String("available"), BalanceMode: String("one_balance"), Currency: String("USD"),
				WorkspaceBalance: String("3.379184"), BillingMode: String("prepaid_auto_topup"),
				OutstandingDebt: String("1"), IsStale: Bool(true), ReadAt: String("2026-01-01T00:00:00.123456+00:00"),
			},
		},
		{
			name: "unavailable", version: "2027-01-25",
			payload: `{
				"balance":null,"balance_status":"unavailable","balance_mode":"one_balance","currency":"USD",
				"workspace_balance":"3.379184","granted_balance":"0","billing_mode":"post_paid",
				"outstanding_debt":null,"unbilled_amount":"1","tier":"ENTERPRISE","is_stale":false,
				"read_at":"2026-01-01T00:00:00Z"
			}`,
			want: BillingBalance{
				GrantedBalance: "0", Tier: "ENTERPRISE",
				BalanceStatus: String("unavailable"), BalanceMode: String("one_balance"), Currency: String("USD"),
				WorkspaceBalance: String("3.379184"), BillingMode: String("post_paid"),
				UnbilledAmount: String("1"), IsStale: Bool(false), ReadAt: String("2026-01-01T00:00:00Z"),
			},
		},
		{
			name: "zero", version: "2026-12-25",
			payload: `{
				"balance":"0","balance_status":"available","balance_mode":"standard","currency":"USD",
				"workspace_balance":"0","granted_balance":"0","billing_mode":"prepaid",
				"outstanding_debt":"0","unbilled_amount":null,"tier":"PRO","is_stale":false,
				"read_at":"2026-01-01T00:00:00Z"
			}`,
			want: BillingBalance{
				Balance: String("0"), GrantedBalance: "0", Tier: "PRO",
				BalanceStatus: String("available"), BalanceMode: String("standard"), Currency: String("USD"),
				WorkspaceBalance: String("0"), BillingMode: String("prepaid"),
				OutstandingDebt: String("0"), IsStale: Bool(false), ReadAt: String("2026-01-01T00:00:00Z"),
			},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			client, seen := recordingServer(t, http.StatusOK, tt.payload)
			if tt.version != "" {
				WithAPIVersion(tt.version)(client)
			}
			result, err := client.GetBillingBalance(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			wantVersion := tt.version
			if wantVersion == "" {
				wantVersion = "2026-12-25"
			}
			if len(*seen) != 1 || (*seen)[0].method != http.MethodGet || (*seen)[0].path != "/billing/balance" ||
				(*seen)[0].header.Get("X-Phala-Version") != wantVersion {
				t.Fatalf("unexpected request: %+v", *seen)
			}
			if !reflect.DeepEqual(result, &tt.want) {
				t.Fatalf("balance = %+v, want %+v", result, tt.want)
			}
		})
	}
}

func TestBillingBalanceLegacyJSON(t *testing.T) {
	var ledger BillingBalance
	if err := json.Unmarshal([]byte(legacyBalanceJSON), &ledger); err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(ledger)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), `"outstanding_debt"`) || strings.Contains(string(encoded), `"unbilled_amount"`) {
		t.Fatalf("legacy JSON includes snapshot fields: %s", encoded)
	}
}

func TestGetBillingBalanceErrors(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusNotFound} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			client, _ := recordingServer(t, status, `{"detail":"Billing balance read failed"}`)
			result, err := client.GetBillingBalance(context.Background())
			requireAPIStatus(t, err, status)
			if result != nil {
				t.Fatalf("got %+v on HTTP %d, want nil", result, status)
			}
		})
	}
}

func TestGetBillingBalanceMalformedResponse(t *testing.T) {
	for name, payload := range map[string]string{
		"incomplete snapshot": `{"balance":null,"balance_status":"unavailable"}`,
		"null ledger":         strings.Replace(legacyBalanceJSON, `"3.379184"`, `null`, 1),
		"numeric amount":      strings.Replace(legacyBalanceJSON, `"3.379184"`, `2.37`, 1),
		"available but null":  strings.Replace(staleBalanceJSON, `"-0.000078"`, `null`, 1),
	} {
		t.Run(name, func(t *testing.T) {
			client, _ := recordingServer(t, http.StatusOK, payload)
			if result, err := client.GetBillingBalance(context.Background()); err == nil || result != nil {
				t.Fatalf("got %+v, %v; want nil and an error", result, err)
			}
		})
	}
}

func TestDefaultAuthKeepsCredits(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"credits":{"balance":"0","is_post_paid":false}}`)
	me, err := client.GetCurrentUser(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got := (*seen)[0].header.Get("X-Phala-Version"); got != "2026-12-25" {
		t.Fatalf("unexpected auth version: %q", got)
	}
	want := CreditsInfo{Balance: String("0"), IsPostPaid: Bool(false)}
	if !reflect.DeepEqual(me.Credits, want) {
		t.Fatalf("credits = %+v, want %+v", me.Credits, want)
	}
}

func TestMissingAuthCreditsAreNotZero(t *testing.T) {
	client, seen := recordingServer(t, http.StatusOK, `{"workspace":{"tier":"LEVEL_1"}}`)
	WithAPIVersion("2027-01-25")(client)
	me, err := client.GetCurrentUser(context.Background())
	if err != nil || me.Workspace.Tier != "LEVEL_1" || me.Credits.Balance != nil || me.Credits.IsPostPaid != nil {
		t.Fatalf("unexpected auth: %+v, %v", me, err)
	}
	if got := (*seen)[0].header.Get("X-Phala-Version"); got != "2027-01-25" {
		t.Fatalf("unexpected auth version: %q", got)
	}
	encoded, err := json.Marshal(me)
	if err != nil || strings.Contains(string(encoded), `"credits"`) {
		t.Fatalf("auth without credits: %s, %v", encoded, err)
	}
}

func TestGetBillingBalanceAcceptsMinimalAvailableSnapshot(t *testing.T) {
	const payload = `{"balance":"1.25","granted_balance":"0","tier":"LEVEL_1","balance_status":"available"}`
	client, tr := newFakeClient(t, 0, fakeReply{status: http.StatusOK, body: payload})
	got, err := client.GetBillingBalance(context.Background())
	if err != nil || got == nil {
		t.Fatalf("minimal available snapshot rejected: got=%+v err=%v", got, err)
	}
	if got.Balance == nil || *got.Balance != "1.25" {
		t.Fatalf("balance = %+v, want 1.25", got.Balance)
	}
	if got.BalanceStatus == nil || *got.BalanceStatus != "available" {
		t.Fatalf("balance_status = %+v, want available", got.BalanceStatus)
	}
	if tr.requests() != 1 {
		t.Fatalf("requests = %d, want 1", tr.requests())
	}
}
