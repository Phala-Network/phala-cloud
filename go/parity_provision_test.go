package phala

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestGPURentalProvisionWire(t *testing.T) {
	const pollURL = "/api/v1/gpu-rental/stages/stage-token/status"
	redirectURL := strings.Replace(pollURL, "stage-token", "redirect-token", 1)
	redirectTarget := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("followed a redirect with the stage token")
	}))
	defer redirectTarget.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && (r.URL.Path == pollURL || r.URL.Path == redirectURL) {
			for _, header := range []string{"X-API-Key", "Authorization", "Cookie", "X-Phala-Workspace"} {
				if len(r.Header.Values(header)) != 0 {
					t.Errorf("guest poll sent %s", header)
				}
			}
			if r.URL.Path == redirectURL {
				http.Redirect(w, r, redirectTarget.URL+pollURL, http.StatusTemporaryRedirect)
				return
			}
			w.Write([]byte(`{"status":"pending","order_id":"gord_0123456789"}`))
			return
		}
		if r.Method != http.MethodPost || r.URL.Path != "/api/v1/cvms" {
			t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		var req struct {
			Token     string                  `json:"token"`
			GPURental *GPURentalLaunchOptions `json:"gpu_rental"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		switch req.Token {
		case "paid-token":
			w.Write([]byte(`{"order_id":"gord_0123456789","status":"pending","deployment_name":"test-gpu","requested_start_time":null,"upfront_charge":"7.98","provisioning_fee":"3.99"}`))
		case "payment-token":
			w.WriteHeader(http.StatusPaymentRequired)
			w.Write([]byte(`{"error_code":"ERR-04-402","message":"Prepayment required to commit GPU rental order","stage_id":"gord_0123456789","payment_url":"https://cloud.phala.com/pay/gpu-order/stage-token","poll_url":"` + pollURL + `","expires_at":"2026-12-10T08:12:00Z","amount":"7.98","currency":"USD","breakdown":{"provisioning_fee":"3.99","prepaid_usage":"3.99"}}`))
		default:
			if req.GPURental == nil || req.GPURental.Plan == nil || *req.GPURental.Plan != GPURentalOnDemand ||
				req.GPURental.AutoRenew == nil || *req.GPURental.AutoRenew {
				t.Errorf("unexpected GPU rental options: %+v", req.GPURental)
			}
			w.Write([]byte(`{"compose_hash":"hash","token":"paid-token","gpu_rental_quote":{"is_rental_order":true,"sku_price_id":"gprice_0123456789","region":"us-west","plan":"on_demand","commitment_days":null,"hourly_rate":"3.99","provisioning_fee":"3.99","included_disk_gb":100,"prepaid_usage":"3.99","upfront_charge":"7.98","available_balance":"10.00","shortfall":"0.00"}}`))
		}
	}))
	defer server.Close()

	ctx := context.Background()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	origin, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	jar.SetCookies(origin, []*http.Cookie{{Name: "session_token", Value: "cookie-jar"}})
	httpClient := server.Client()
	httpClient.Jar = jar
	client, err := NewClient(
		WithAPIKey("key"),
		WithWorkspace("workspace"),
		WithHeader("Authorization", "Bearer token"),
		WithHeader("Cookie", "session_token=default-cookie"),
		WithHTTPClient(httpClient),
		WithBaseURL(server.URL+"/api/v1"),
	)
	if err != nil {
		t.Fatal(err)
	}
	plan, autoRenew := GPURentalOnDemand, false
	provision, err := client.ProvisionCVM(ctx, &ProvisionCVMRequest{
		Name: "test-gpu", GPURental: &GPURentalLaunchOptions{Plan: &plan, AutoRenew: &autoRenew},
	})
	if err != nil || provision.GPURentalQuote == nil || provision.GPURentalQuote.UpfrontCharge != "7.98" {
		t.Fatalf("provision = %+v, %v", provision, err)
	}
	if disk := provision.GPURentalQuote.IncludedDiskGB; disk == nil || *disk != 100 {
		t.Fatalf("included disk = %v, want 100 GB", disk)
	}
	commit, err := client.CommitCVMProvision(ctx, &CommitCVMProvisionRequest{Token: &provision.Token})
	if err != nil || commit.GPURentalOrder == nil || commit.GPURentalOrder.OrderID != "gord_0123456789" {
		t.Fatalf("commit = %+v, %v", commit, err)
	}
	paymentToken := "payment-token"
	_, err = client.CommitCVMProvision(ctx, &CommitCVMProvisionRequest{Token: &paymentToken})
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("wanted APIError, got %v", err)
	}
	payment, ok := apiErr.GPURentalPaymentRequired()
	if !ok || payment.PollURL != pollURL || payment.PaymentURL != "https://cloud.phala.com/pay/gpu-order/stage-token" || payment.Breakdown.ProvisioningFee != "3.99" {
		t.Fatalf("payment = %+v, %v", payment, ok)
	}
	status, err := client.GetGPURentalStageStatus(ctx, payment.PollURL)
	if err != nil || status.OrderID == nil || *status.OrderID != "gord_0123456789" {
		t.Fatalf("status = %+v, %v", status, err)
	}
	_, err = client.GetGPURentalStageStatus(ctx, redirectURL)
	if !errors.As(err, &apiErr) || apiErr.StatusCode != http.StatusTemporaryRedirect {
		t.Fatalf("expected a redirect error, got %v", err)
	}
	if location := apiErr.Headers.Get("Location"); location != redirectTarget.URL+"/api/v1/gpu-rental/stages/REDACTED/status" {
		t.Fatalf("redirect location = %q", location)
	}
	if _, err := client.GetGPURentalStageStatus(ctx, "https://untrusted.example"+pollURL); err == nil {
		t.Fatal("accepted off-origin poll URL")
	}
}

func TestGPURentalStageAPIError(t *testing.T) {
	const token = "private-stage-token"
	const pollURL = "/api/v1/gpu-rental/stages/" + token + "/status"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Request-ID", "payment-status-request")
		w.Header().Set("X-Stage-Echo", r.URL.Path)
		w.WriteHeader(http.StatusForbidden)
		fmt.Fprintf(w, `{"error_code":"ERR-04-403","detail":{"%s":["%s"]},"details":[{"field":"%s","message":"Invalid %s","value":{"nested":["%s"]}}],"suggestions":["Check %s"],"links":[{"url":"https://cloud.phala.com/pay/gpu-order/other-stage-token","label":"%s"}],"escaped":"\u0070rivate-stage-token"}`, token, pollURL, token, token, pollURL, token, token)
	}))
	defer server.Close()
	client, err := NewClient(WithBaseURL(server.URL))
	if err != nil {
		t.Fatal(err)
	}
	_, err = client.GetGPURentalStageStatus(context.Background(), pollURL)
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.StatusCode != http.StatusForbidden ||
		apiErr.RequestID != "payment-status-request" || apiErr.ErrorCode != "ERR-04-403" {
		t.Fatalf("unexpected API error: %v", err)
	}
	rendered := []string{err.Error(), apiErr.FormatError(), fmt.Sprintf("%+v", apiErr.Headers), fmt.Sprintf("%+v", apiErr.Detail), apiErr.Body}
	for _, value := range rendered {
		if !strings.Contains(value, "REDACTED") || strings.Contains(value, token) || strings.Contains(value, "other-stage-token") || strings.Contains(value, `\u0070rivate-stage-token`) {
			t.Fatalf("unexpected diagnostic: %s", value)
		}
	}
	if apiErr.Suggestions[0] != "Check REDACTED" || apiErr.Links[0].Label != "REDACTED" {
		t.Fatalf("unexpected structured error: %s", apiErr.FormatError())
	}
}

func TestGPURentalStageRetryDeadlineRedactsError(t *testing.T) {
	const token = "private-stage-token"
	const pollURL = "/api/v1/gpu-rental/stages/" + token + "/status"
	for _, status := range []int{http.StatusTooManyRequests, http.StatusServiceUnavailable} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Retry-After", "60")
				w.WriteHeader(status)
				fmt.Fprintf(w, `{"message":"Cannot check %s yet"}`, r.URL.Path)
			}))
			defer server.Close()
			client, err := NewClient(WithBaseURL(server.URL), WithMaxRetries(1))
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, err = client.GetGPURentalStageStatus(ctx, pollURL)
			var apiErr *APIError
			if !errors.Is(err, context.DeadlineExceeded) || !errors.As(err, &apiErr) ||
				apiErr.StatusCode != status || apiErr.RetryAfter() != time.Minute {
				t.Fatalf("expected a retry deadline wrapping the stage API error, got %v", err)
			}
			for _, message := range []string{err.Error(), apiErr.Error()} {
				if !strings.Contains(message, "/stages/REDACTED/status") || strings.Contains(message, token) {
					t.Fatalf("unexpected diagnostic: %s", message)
				}
			}
		})
	}
}

func TestGPURentalStageTransportError(t *testing.T) {
	const token = "sensitive-stage-token"
	const pollURL = "/api/v1/gpu-rental/stages/" + token + "/status"
	for _, cause := range []error{context.Canceled, context.DeadlineExceeded} {
		t.Run(cause.Error(), func(t *testing.T) {
			transport := roundTripFunc(func(req *http.Request) (*http.Response, error) {
				if req.URL.Path != pollURL {
					t.Fatalf("transport path = %s", req.URL.Path)
				}
				return nil, fmt.Errorf("transport failed for %s: %w", req.URL, cause)
			})
			client, err := NewClient(
				WithBaseURL("https://api.example"),
				WithHTTPClient(&http.Client{Transport: transport}),
			)
			if err != nil {
				t.Fatal(err)
			}
			_, err = client.GetGPURentalStageStatus(context.Background(), pollURL)
			if !errors.Is(err, cause) {
				t.Fatalf("error = %v, want %v", err, cause)
			}
			var urlErr *url.Error
			if !errors.As(err, &urlErr) || urlErr.URL != "https://api.example/api/v1/gpu-rental/stages/REDACTED/status" {
				t.Fatalf("expected a redacted URL error, got %v", err)
			}
			if strings.Contains(err.Error(), token) || strings.Contains(urlErr.Err.Error(), token) {
				t.Fatalf("transport error exposed the stage token: %v", err)
			}
		})
	}
}

func TestProvisionCurrentSchemaWire(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if _, ok := body["instance_type"]; ok {
			t.Errorf("instance_type should be omitted: %s", body["instance_type"])
		}
		if string(body["ssh_key_ids"]) != "[]" || string(body["env_keys"]) != "[]" {
			t.Errorf("replacement arrays: %s %s", body["ssh_key_ids"], body["env_keys"])
		}
		var compose map[string]json.RawMessage
		json.Unmarshal(body["compose_file"], &compose)
		if _, ok := compose["docker_compose_file"]; ok {
			t.Errorf("optional compose body present: %s", compose["docker_compose_file"])
		}
		if string(compose["kms_enabled"]) != "false" || string(compose["verity_volumes"]) != "[]" {
			t.Errorf("compose fields: %s", body["compose_file"])
		}
		w.Write([]byte(`{}`))
	}))
	defer server.Close()
	c, _ := NewClient(WithAPIKey("key"), WithBaseURL(server.URL))
	disabled := false
	_, err := c.ProvisionCVM(context.Background(), &ProvisionCVMRequest{Name: "hello", SSHKeyIDs: []string{}, EnvKeys: []string{}, ComposeFile: &ComposeFile{Name: "hello", KMSEnabled: &disabled, VerityVolumes: []VerityVolume{}}})
	if err != nil {
		t.Fatal(err)
	}
}
